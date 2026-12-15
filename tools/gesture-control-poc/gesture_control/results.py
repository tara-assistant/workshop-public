"""Pure result ordering and post-command capture barrier. No I/O or clock reads."""
from math import isfinite


MAX_RESULT_AGE = 0.45


class ResultGate:
    def __init__(self):
        self.capture_after = float('-inf')
        self.sequence = -1
        self.captured = float('-inf')

    def invalidate(self, now):
        """Require a capture strictly after command completion, including queued work."""
        self.capture_after = max(self.capture_after, now)

    @staticmethod
    def fresh(captured, completed, now):
        return (all(isfinite(t) for t in (captured, completed, now))
                and captured <= completed <= now
                and now - captured <= MAX_RESULT_AGE
                and now - completed <= MAX_RESULT_AGE)

    def accept(self, sequence, captured, completed, now):
        # Watermarks survive commands. A rejected result cannot later become new.
        if sequence <= self.sequence:
            return False
        self.sequence = sequence
        if not self.fresh(captured, completed, now) or captured <= self.captured:
            return False
        self.captured = captured
        return captured > self.capture_after
