/* Orbital data, scale choices and facts. World units: Sun at the origin, 1 unit is a stylised AU. */
window.DATA = (function(){
  const D = {};
  D.GAL = { R: 40000, D: 21000 };          // galaxy radius, Sun's distance from the centre (world units)
  D.LY_PER_UNIT = 26000 / 21000;            // for readouts at galactic scale

  D.sun = {
    id:'sun', name:'Sun', kind:'star', R:4.6, frame:30, realR:695700, color:'#ffcf70',
    type:'G-type main-sequence star',
    desc:'A hot ball of plasma holding 99.86% of the Solar System\'s mass. Its churning surface boils in granules the size of Texas.',
    facts:[['Diameter','1,391,000 km'],['Surface','5,500 \u00b0C'],['Core','15 million \u00b0C'],['Age','4.6 billion years'],['Mass','333,000 Earths'],['Spin','25 days (equator)']]
  };

  D.planets = [
    { id:'mercury', name:'Mercury', R:0.40, orbit:11, period:87.969, L0:252.25, spinH:1407.6, tilt:0.03, realR:2439.7, color:'#b8ab9c',
      type:'Terrestrial planet', desc:'A cratered, airless world that swings around the Sun in 88 days. Days are scorching, nights are freezing.',
      facts:[['Diameter','4,879 km'],['Year','88 days'],['Day (sunrise to sunrise)','176 Earth days'],['Surface','-180 to 430 \u00b0C'],['Moons','0'],['From Sun','0.39 AU']] },
    { id:'venus', name:'Venus', R:0.98, orbit:16.5, period:224.701, L0:181.98, spinH:5832.5, tilt:177.36, realR:6051.8, color:'#e6c58a',
      type:'Terrestrial planet', desc:'Wrapped in sulphuric acid clouds and a crushing greenhouse atmosphere. It spins backwards, very slowly.',
      facts:[['Diameter','12,104 km'],['Year','225 days'],['Spin','243 days, retrograde'],['Surface','465 \u00b0C'],['Moons','0'],['From Sun','0.72 AU']] },
    { id:'earth', name:'Earth', R:1.05, orbit:23, period:365.256, L0:100.46, spinH:23.934, tilt:23.44, realR:6371, color:'#5aa0ff',
      type:'Terrestrial planet', desc:'Our home: liquid oceans, swirling clouds and a thin blue atmosphere. Its night side glows with city lights.',
      facts:[['Diameter','12,742 km'],['Year','365.25 days'],['Day','23 h 56 min'],['Mean surface','15 \u00b0C'],['Moons','1'],['From Sun','1.00 AU']] },
    { id:'mars', name:'Mars', R:0.56, orbit:31, period:686.98, L0:355.45, spinH:24.623, tilt:25.19, realR:3389.5, color:'#d2683c',
      type:'Terrestrial planet', desc:'A cold red desert with polar ice caps, dark volcanic plains, Olympus Mons and the giant canyon Valles Marineris.',
      facts:[['Diameter','6,779 km'],['Year','687 days'],['Day','24 h 37 min'],['Mean surface','-63 \u00b0C'],['Moons','2'],['From Sun','1.52 AU']] },
    { id:'jupiter', name:'Jupiter', R:2.9, orbit:66, period:4332.59, L0:34.40, spinH:9.925, tilt:3.13, realR:69911, color:'#d9a877',
      type:'Gas giant', desc:'The largest planet, banded by jet streams. The Great Red Spot is a storm wider than Earth that has raged for centuries.',
      facts:[['Diameter','139,820 km'],['Year','11.9 years'],['Day','9 h 56 min'],['Cloud tops','-110 \u00b0C'],['Moons','95 known'],['From Sun','5.20 AU']] },
    { id:'saturn', name:'Saturn', R:2.5, orbit:92, period:10759.22, L0:49.94, spinH:10.656, tilt:26.73, realR:58232, color:'#e6d09a',
      type:'Gas giant', desc:'Famous for its broad, bright rings of ice and rock. Light enough that it would float in a big enough bath.',
      facts:[['Diameter','116,460 km'],['Year','29.4 years'],['Day','10 h 33 min'],['Cloud tops','-140 \u00b0C'],['Moons','146 known'],['From Sun','9.58 AU']] },
    { id:'uranus', name:'Uranus', R:1.75, orbit:120, period:30688.5, L0:313.23, spinH:17.24, tilt:97.77, realR:25362, color:'#9fe0e6',
      type:'Ice giant', desc:'A pale cyan ice giant knocked onto its side, so each pole gets 42 years of sunlight, then 42 of darkness.',
      facts:[['Diameter','50,724 km'],['Year','84 years'],['Day','17 h 14 min'],['Cloud tops','-195 \u00b0C'],['Moons','28 known'],['From Sun','19.2 AU']] },
    { id:'neptune', name:'Neptune', R:1.7, orbit:148, period:60182, L0:304.88, spinH:16.11, tilt:28.32, realR:24622, color:'#4a6cf0',
      type:'Ice giant', desc:'A deep blue world with the fastest winds in the Solar System, over 2,000 km/h, and a dark storm that comes and goes.',
      facts:[['Diameter','49,244 km'],['Year','164.8 years'],['Day','16 h 6 min'],['Cloud tops','-200 \u00b0C'],['Moons','16 known'],['From Sun','30.1 AU']] }
  ];

  // moons: a = orbit radius (world units), period in days (negative = retrograde), realA in km
  D.moons = [
    { id:'moon', name:'Moon', parent:'earth', R:0.29, a:3.6, period:27.32, phase:1.2, incl:5.1, realR:1737.4, realA:384400, color:'#c8c8c8', surf:'moon',
      type:'Natural satellite of Earth', desc:'Tidally locked: the same face always looks at Earth. Its dark maria are ancient lava plains.',
      facts:[['Diameter','3,474 km'],['Orbit','27.3 days'],['From Earth','384,400 km'],['Gravity','1/6 of Earth'],['Surface','-170 to 120 \u00b0C'],['Origin','Giant impact, ~4.5 Gyr ago']] },
    { id:'io', name:'Io', parent:'jupiter', R:0.30, a:4.6, period:1.769, phase:0.4, incl:0.0, realR:1821.6, realA:421700, color:'#e8d060', surf:'io',
      type:'Moon of Jupiter', desc:'The most volcanically active body known, with sulphur lava lakes and plumes rising hundreds of kilometres.',
      facts:[['Diameter','3,643 km'],['Orbit','1.77 days'],['From Jupiter','421,700 km'],['Volcanoes','400+ active'],['Surface','Sulphur and basalt']] },
    { id:'europa', name:'Europa', parent:'jupiter', R:0.26, a:5.9, period:3.551, phase:2.4, incl:0.5, realR:1560.8, realA:671000, color:'#d9cdb8', surf:'europa',
      type:'Moon of Jupiter', desc:'An ice shell cracked by tides, hiding a global saltwater ocean that may hold twice the water of all Earth\'s seas.',
      facts:[['Diameter','3,122 km'],['Orbit','3.55 days'],['From Jupiter','671,000 km'],['Ocean depth','60-150 km'],['Surface','Water ice']] },
    { id:'ganymede', name:'Ganymede', parent:'jupiter', R:0.42, a:7.6, period:7.155, phase:4.6, incl:0.2, realR:2634.1, realA:1070400, color:'#a89d90', surf:'ganymede',
      type:'Moon of Jupiter', desc:'The largest moon in the Solar System, bigger than Mercury, and the only one with its own magnetic field.',
      facts:[['Diameter','5,268 km'],['Orbit','7.15 days'],['From Jupiter','1,070,400 km'],['Magnetic field','Yes'],['Surface','Ice and dark rock']] },
    { id:'callisto', name:'Callisto', parent:'jupiter', R:0.38, a:9.8, period:16.689, phase:5.7, incl:0.3, realR:2410.3, realA:1882700, color:'#6d6359', surf:'callisto',
      type:'Moon of Jupiter', desc:'One of the most heavily cratered surfaces known, almost unchanged for four billion years.',
      facts:[['Diameter','4,821 km'],['Orbit','16.7 days'],['From Jupiter','1,882,700 km'],['Surface','Ancient, cratered']] },
    { id:'titan', name:'Titan', parent:'saturn', R:0.44, a:9.6, period:15.945, phase:1.0, incl:0.3, realR:2574.7, realA:1221900, color:'#e09a4a', surf:'titan',
      type:'Moon of Saturn', desc:'Shrouded in a thick orange nitrogen haze, with methane rain, rivers and lakes of liquid hydrocarbons.',
      facts:[['Diameter','5,150 km'],['Orbit','15.9 days'],['From Saturn','1,221,900 km'],['Pressure','1.5x Earth'],['Surface','-179 \u00b0C']] },
    { id:'triton', name:'Triton', parent:'neptune', R:0.32, a:3.9, period:-5.877, phase:3.0, incl:23.0, realR:1353.4, realA:354800, color:'#e6cfd0', surf:'triton',
      type:'Moon of Neptune', desc:'Orbits backwards, a captured Kuiper Belt object. Nitrogen geysers erupt across its pink-white frozen surface.',
      facts:[['Diameter','2,707 km'],['Orbit','5.88 days, retrograde'],['From Neptune','354,800 km'],['Surface','-235 \u00b0C']] }
  ];

  D.belt = { inner: 38, outer: 51, name:'Asteroid Belt', id:'belt', kind:'special', R:7, frame:34, color:'#a79a8a',
    type:'Region between Mars and Jupiter', desc:'Millions of rocky leftovers from planet formation, spread so thinly that spacecraft fly through with ease. Ceres, the largest, is a dwarf planet.',
    facts:[['Orbit','2.1 to 3.3 AU'],['Total mass','~4% of the Moon'],['Largest','Ceres, 940 km'],['Known objects','1.3 million+']] };

  D.sgra = { id:'sgra', name:'Sagittarius A*', kind:'special', R:1.0, frame:36, color:'#ffb060', galactic:true,
    type:'Supermassive black hole', desc:'The black hole at the heart of the Milky Way. Gas spirals in as a glowing accretion disk, and its gravity bends the light of everything behind it.',
    facts:[['Mass','4.3 million Suns'],['Event horizon','~24 million km'],['From Sun','26,000 light-years'],['Imaged','2022, Event Horizon Telescope'],['Orbiting star S2','16 years per orbit']] };

  D.milky = { id:'milky', name:'Milky Way', kind:'special', R:40000, frame:105000, color:'#9fb8ff', galactic:true,
    type:'Barred spiral galaxy', desc:'Our home galaxy: a spinning disk of gas, dust and a few hundred billion stars. The Sun sits in a minor arm, two thirds of the way out.',
    facts:[['Diameter','~100,000 light-years'],['Stars','100-400 billion'],['Sun orbit','230 million years'],['Age','~13.6 billion years'],['Central bulge','Old yellow stars']] };

  return D;
})();
