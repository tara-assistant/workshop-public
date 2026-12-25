const WINDOW_SECONDS = 3;
const COLORS = {
  grid: 'rgba(174, 197, 197, 0.13)',
  muted: '#72868a',
  body: '#5ed8ca',
  wheel: '#ffae70',
};

function sizeCanvas(canvas) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(bounds.width * ratio));
  const height = Math.max(1, Math.round(bounds.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width: bounds.width, height: bounds.height, ratio };
}

function displayMillimetres(value) {
  const millimetres = value * 1000;
  return Math.abs(millimetres) < 0.05 ? 0 : millimetres;
}

export function drawResponseChart(canvas, samples, currentTime) {
  const { width, height, ratio } = sizeCanvas(canvas);
  if (width < 2 || height < 2) return;

  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const plot = { left: 38, right: 9, top: 10, bottom: 20 };
  plot.width = Math.max(1, width - plot.left - plot.right);
  plot.height = Math.max(1, height - plot.top - plot.bottom);

  const start = currentTime >= WINDOW_SECONDS ? currentTime - WINDOW_SECONDS : 0;
  const end = currentTime >= WINDOW_SECONDS ? currentTime : WINDOW_SECONDS;
  const visible = samples.filter((sample) => sample.time >= start && sample.time <= end);
  let largest = 0;
  for (const sample of visible) {
    largest = Math.max(largest, Math.abs(displayMillimetres(sample.body)), Math.abs(displayMillimetres(sample.wheel)));
  }
  const limit = Math.max(20, Math.ceil(largest / 20) * 20);

  context.font = '8px Cascadia Mono, Consolas, monospace';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.fillStyle = COLORS.muted;
  for (const tick of [limit, 0, -limit]) {
    const y = plot.top + (limit - tick) / (2 * limit) * plot.height;
    context.beginPath();
    context.strokeStyle = tick === 0 ? 'rgba(174,197,197,0.3)' : COLORS.grid;
    context.setLineDash(tick === 0 ? [3, 4] : []);
    context.moveTo(plot.left, y);
    context.lineTo(plot.left + plot.width, y);
    context.stroke();
    context.fillText(`${tick}`, plot.left - 7, y);
  }
  context.setLineDash([]);

  for (let index = 0; index <= 4; index += 1) {
    const x = plot.left + plot.width * index / 4;
    context.beginPath();
    context.strokeStyle = COLORS.grid;
    context.moveTo(x, plot.top);
    context.lineTo(x, plot.top + plot.height);
    context.stroke();
  }

  for (let index = 0; index <= 2; index += 1) {
    const x = plot.left + plot.width * index / 2;
    const label = currentTime >= WINDOW_SECONDS
      ? (index * WINDOW_SECONDS / 2 - WINDOW_SECONDS).toFixed(1)
      : (index * WINDOW_SECONDS / 2).toFixed(1);
    context.textAlign = index === 0 ? 'left' : index === 2 ? 'right' : 'center';
    context.textBaseline = 'top';
    context.fillStyle = COLORS.muted;
    context.fillText(label, x, plot.top + plot.height + 7);
  }

  const drawTrace = (key, color) => {
    if (visible.length === 0) return;
    context.beginPath();
    context.strokeStyle = color;
    context.lineWidth = 1.8;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    visible.forEach((sample, index) => {
      const x = plot.left + (sample.time - start) / WINDOW_SECONDS * plot.width;
      const value = Math.max(-limit, Math.min(limit, displayMillimetres(sample[key])));
      const y = plot.top + (limit - value) / (2 * limit) * plot.height;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    if (visible.length === 1) {
      const sample = visible[0];
      const x = plot.left + (sample.time - start) / WINDOW_SECONDS * plot.width;
      const value = Math.max(-limit, Math.min(limit, displayMillimetres(sample[key])));
      const y = plot.top + (limit - value) / (2 * limit) * plot.height;
      context.arc(x, y, 1.8, 0, 2 * Math.PI);
      context.fillStyle = color;
      context.fill();
      return;
    }
    context.stroke();
  };

  drawTrace('body', COLORS.body);
  drawTrace('wheel', COLORS.wheel);
}
