const frog = [
  "    ######        ######",
  "   #lllllg#      #lllllg#",
  "  #lwwwllgg######lwwwllgg#",
  "  #gwwwwwwgllllllgwwwwwwg#",
  "  #gwww#wwggllllggwww#wws#",
  "  #gww####ggggggggww####s#",
  "  #gww####ggggggggww####s#",
  " #lggwwwwggggggggggwwwwggs#",
  " #ggpppggg#ggggg#gggpppggs#",
  " #ggpppgggg#####ggggpppgss#",
  "  #sgggggggg###ggggggggss#",
  "   ##ssgggggggggggggsss##",
  "  ###rr##############or#",
  " #ooorroooooorrrrrrroorr#",
  "#rrr##rrrrrrrrrrrrrrrdd#",
  "### #glg##cccccccc##ggg#",
  "   #llgg#cwwwwwwwwc#gglg#",
  "   #gggs#cwwwwwwwwc#sggg#",
  "    ####scwwwwwwwwcs####",
  "   #glggscwwwwwwwccsgglg#",
  "  #gllgggsccccccccsgggllg#",
  "  #ggggsss########sssgggg#",
  "   #######        #######",
];
const ink = "#13132c",
  palette = {
    "#": ink,
    g: "#77ed59",
    l: "#c1ff77",
    w: "#fffef1",
    s: "#34b955",
    c: "#ffe7a4",
    p: "#ff8997",
    r: "#ff505d",
    o: "#ff9861",
    d: "#b12958",
  };
function sprite(ctx, rows, x, y, s, colors = palette) {
  rows.forEach((row, i) =>
    [...row].forEach((c, j) => {
      if (c !== " ") {
        ctx.fillStyle = colors[c];
        ctx.fillRect(x + j * s, y + i * s, s, s);
      }
    }),
  );
}
export function drawFrog(canvas, head = false) {
  canvas.width = 28;
  canvas.height = head ? 12 : 23;
  sprite(canvas.getContext("2d"), frog, 0, 0, 1);
}
export function landscape(canvas) {
  const w = (canvas.width = Math.round(canvas.clientWidth / 3)),
    h = (canvas.height = Math.round(canvas.clientHeight / 3)),
    ctx = canvas.getContext("2d");
  let seed = 194;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function box(x, y, width, height, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x), Math.floor(y), width, height);
  }
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  ["#11112b", "#1e1b48", "#443581", "#9664c2", "#fd98b2"].forEach((c, i) =>
    sky.addColorStop(i * 0.25, c),
  );
  box(0, 0, w, h, sky);
  for (let i = 0; i < (w * h) / 530; i++) {
    let x = rand() * w,
      y = rand() * h * 0.82;
    if (
      (w > 230 &&
        x / w > 0.05 &&
        x / w < 0.55 &&
        y / h > 0.09 &&
        y / h < 0.8) ||
      (w <= 230 && y / h < 0.29)
    )
      continue;
    box(x, y, 1, 1, rand() < 0.6 ? "#9189cf" : "#fff4eb");
    if (rand() < 0.08) {
      box(x - 1, y, 3, 1, "#fde9c9");
      box(x, y - 1, 1, 3, "#fde9c9");
    }
  }
  // Rounded banks of dusk cloud. Keep the text area quiet.
  const horizons =
    w > 230
      ? [
          [0.01, 0.67],
          [0.39, 0.73],
          [0.91, 0.52],
          [0.63, 0.64],
        ]
      : [
          [0.04, 0.61],
          [0.95, 0.66],
        ];
  for (const [cx, cy] of horizons) {
    const base = Math.floor(h * cy);
    const width = Math.floor(Math.min(w * 0.21, 86));
    const center = Math.floor(cx * w);
    for (let x = -width; x <= width; x += 2) {
      const u = x / width;
      const rise = Math.floor(
        Math.max(0, 1 - u * u) *
          (5 + 3 * Math.cos(u * 9) + 2 * Math.sin(u * 16)) *
          Math.min(1, width / 50),
      );
      box(center + x, base - rise, 2, rise + 1, "#d585d633");
      if (rise > 2) box(center + x, base - rise, 2, 1, "#ffc0d642");
    }
    box(center - width * 0.6, base + 3, width, 1, "#ffaec748");
  }
  function pine(x, y, n, c) {
    for (let j = 0; j < n; j++) {
      let r = Math.floor(
        j *
          0.2 *
          (1 + (j % Math.max(3, Math.ceil(n / 5))) / Math.max(4, n / 4)),
      );
      box(x - r, y - n + j, r * 2 + 1, 1, c);
    }
  }
  for (let i = 0; i < 4; i++) {
    const color = ["#6546a0", "#483580", "#28205c", "#141431"][i];
    let noise = 0;
    for (let x = 0; x < w; x++) {
      noise = noise * 0.95 + rand() * 1.8 - 0.9;
      let y =
        h * (0.79 + i * 0.063) +
        Math.sin(x * 0.046 + i * 4) * 7 +
        Math.cos(x * 0.115 + i) * 3 +
        noise;
      if (i === 3)
        y =
          h -
          4 +
          Math.sin(x * 0.05) * 3 -
          22 * Math.pow(Math.abs(x / w - 0.5) * 2, 6);
      box(x, y, 1, h, color);
      if (i >= 2 && rand() < 0.22)
        pine(
          x,
          y + 1,
          Math.floor(
            (i === 2 ? 9 : 15) *
              rand() *
              (i === 3 ? 0.55 + 3 * Math.pow(Math.abs(x / w - 0.5) * 2, 5) : 1),
          ) + 4,
          color,
        );
    }
  }
}
export function stage(canvas) {
  canvas.width = 180;
  canvas.height = 150;
  const ctx = canvas.getContext("2d");
  function box(x, y, w, h, c) {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  }
  // Draw one small, stepped crescent on the same pixel grid as the flag.
  const glow = ctx.createRadialGradient(136, 22, 6, 136, 22, 24);
  glow.addColorStop(0, "#ffe9b625");
  glow.addColorStop(1, "#ffe9b600");
  box(112, 0, 48, 46, glow);
  for (let y = -9; y <= 9; y++)
    for (let x = -9; x <= 9; x++) {
      const r = x * x + y * y;
      if (r <= 89 && (x - 5) ** 2 + (y + 3) ** 2 > 76)
        box(136 + x, 22 + y, 1, 1, r > 72 ? "#ffd289" : "#fff7ce");
    }

  function island(x, y, w, d) {
    const violet = ["#63417e", "#4b3267", "#362450", "#271f42"];
    for (let k = 0; k < w; k++) {
      const u = Math.abs(((k + 0.5) / w) * 2 - 1);
      const column = Math.floor(k / 6);
      const depth = Math.floor(
        8 +
          (d - 10) * (1 - u ** 1.3) +
          2 * Math.sin(column * 13) +
          Math.cos(k * 0.9),
      );
      const grass =
        6 + Math.floor(1.3 * Math.sin(k * 0.7) + Math.cos(k * 0.32));
      for (let j = 0; j <= depth; j++) {
        const cut = (k + Math.floor(j * 0.24)) % 7;
        const shade = Math.min(
          3,
          Math.floor((j / d) * 2) + (cut >= 4 ? 1 : 0) + (cut === 6 ? 1 : 0),
        );
        const rim = k === 0 || k === w - 1 || j === depth || j === 0;
        box(
          x + k,
          y + j,
          1,
          1,
          rim
            ? ink
            : j < 3
              ? "#c8ff81"
              : j < 4
                ? "#88eb55"
                : j < grass
                  ? "#4abb54"
                  : j < grass + 3
                    ? "#226457"
                    : j === grass + 3
                      ? ink
                      : violet[shade],
        );
      }
    }
    for (const [start, len] of [
      [6, 8],
      [10, 4],
      [w - 14, 10],
      [w - 8, 6],
    ]) {
      for (let i = 0; i < len; i++) {
        const vx = x + start + Math.floor(Math.sin(i * 0.7));
        const vy = y + 6 + i;
        box(vx, vy, 1, 1, "#24855c");
        if (i % 3 === 0) box(vx + (i % 2 ? 1 : -1), vy, 1, 2, "#6bd356");
      }
    }
    for (let k = 3; k < w - 4; k += 7) {
      const ht = 2 + Math.floor(Math.sin(k) * 2);
      box(x + k, y - ht, 1, ht + 1, "#64d653");
      box(x + k + 1, y - 1, 2, 2, "#aff873");
      if (k % 2) {
        box(x + k - 1, y - ht - 1, 3, 1, k % 3 ? "#ff91bc" : "#ffba5a");
        box(x + k, y - ht - 2, 1, 3, k % 3 ? "#ff91bc" : "#ffba5a");
        box(x + k, y - ht - 1, 1, 1, "#fff4b9");
      }
    }
  }
  island(7, 107, 48, 26);
  island(111, 86, 65, 36);
  ctx.beginPath();
  ctx.setLineDash([2.6, 3]);
  ctx.moveTo(29, 103);
  ctx.quadraticCurveTo(70, -10, 137, 82);
  ctx.strokeStyle = "#fff2b7";
  ctx.lineWidth = 1;
  ctx.stroke();
  const coin = [
    "   ####   ",
    "  #yyyy#  ",
    " #ywyyyo# ",
    " #wyoooy# ",
    "#ywyoyoyy#",
    "#ywyoyoyy#",
    "#yyyoyoyy#",
    " #yyoooy# ",
    " #oyyyyo# ",
    "  #oooo#  ",
    "   ####",
  ];
  for (const [x, y] of [
    [32, 65],
    [43, 39],
    [103, 30],
  ])
    sprite(ctx, coin, x, y, 1, {
      "#": "#9a4b23",
      y: "#ffda38",
      w: "#fffcb4",
      o: "#ed8a19",
    });
  for (const [x, y] of [
    [25, 43],
    [80, 26],
    [119, 61],
    [64, 92],
    [158, 16],
    [97, 109],
    [52, 18],
  ]) {
    box(x - 2, y, 5, 1, "#ffda5b");
    box(x, y - 3, 1, 7, "#ffda5b");
    box(x - 1, y - 1, 3, 3, "#ffe872");
    box(x, y, 1, 1, "white");
  }
  // A pair of little toadstools marks the jumping-off point.
  sprite(
    ctx,
    [
      "  ####  ",
      " #rwwr# ",
      "#wrrrrw#",
      "#rrowrr#",
      " ###### ",
      "  #wc#  ",
      "  #cc#  ",
    ],
    14,
    100,
    1,
  );
  sprite(ctx, [" rrw ", "rrror", " #c# "], 22, 104, 1);
  box(145, 39, 2, 47, ink);
  box(145, 39, 1, 46, "#ddd0f9");
  box(144, 37, 4, 4, "#ffcf55");
  for (let i = 0; i < 25; i++) {
    const top = 42 + Math.round(1.6 * Math.sin(i / 4));
    box(147 + i, top, 1, 17, ink);
    box(147 + i, top, 1, 1, "#7368a3");
    box(147 + i, top + 1, 1, 2, "#342954");
  }
  sprite(
    ctx,
    [
      " ##    ## ",
      " ######## ",
      "##########",
      "##########",
      " ######## ",
      "  ######  ",
      "#  ####   ",
      " ######   ",
      "   ####   ",
    ],
    154,
    46,
    1,
    { "#": "white" },
  );
}

// Render pixel frames only while the frog is on screen.
export function codingFrog(canvas) {
  const ctx = canvas.getContext("2d");
  canvas.width = 64;
  canvas.height = 36;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let tick = 0,
    timer;
  function draw() {
    const box = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };
    const phase = tick % 24;
    ctx.clearRect(0, 0, 64, 36);
    box(5, 30, 54, 3, ink);
    box(6, 30, 52, 1, "#a49af4");
    sprite(ctx, frog, 8, 6 + (phase === 6 ? 1 : 0), 1);
    if (phase === 17) {
      for (const x of [12, 26]) {
        box(x, 9, 6, 5, palette.g);
        box(x, 12, 6, 1, ink);
      }
    }
    box(25, 27, 26, 3, ink);
    box(26, 28, 24, 1, "#aaa1e4");
    for (const [x, y] of [
      [19, phase % 4 < 2 ? 24 : 22],
      [26, phase % 4 < 2 ? 22 : 24],
    ]) {
      box(x, y, 7, 5, ink);
      box(x + 1, y + 1, 5, 3, palette.g);
      box(x + 1, y + 1, 3, 1, palette.l);
    }
    for (let y = 0; y < 16; y++) {
      const x = 33 + Math.floor((15 - y) / 4);
      box(x, 12 + y, 21, 1, ink);
      if (y > 0 && y < 15) box(x + 1, 12 + y, 19, 1, "#928ae0");
    }
    box(43, 18, 2, 5, ink);
    box(41, 19, 6, 3, ink);
    box(43, 19, 2, 2, palette.l);
    for (let i = 0; i < 3; i++) {
      const progress = Math.min(1, Math.max(0, (phase - i * 4) / 4));
      if (progress)
        box(
          40 + (i % 2) * 3,
          2 + i * 3,
          Math.ceil((i === 1 ? 7 : 12) * progress),
          1,
          [palette.g, "#ffde73", "#c4a6ff"][i],
        );
    }
    if (phase >= 14 && phase <= 20)
      sprite(ctx, ["  w  ", "  w  ", "wwwww", "  w  ", "  w  "], 56, 4, 1);
    tick++;
  }
  function step() {
    if (!canvas.isConnected) {
      observer.disconnect();
      return;
    }
    draw();
    if (!reduce.matches) timer = setTimeout(step, 135);
  }
  const observer = new IntersectionObserver(([entry]) => {
    clearTimeout(timer);
    if (!canvas.isConnected) {
      observer.disconnect();
      return;
    }
    if (entry.isIntersecting) step();
  });
  observer.observe(canvas);
  tick = 12;
  draw();
}
