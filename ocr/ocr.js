// Чете текст от снимка на документ в самия браузър (Tesseract, Apache 2.0). Снимката не се праща никъде.
// Връща няколко прочита, разделени с \f: приложението взима първия, който става.
(() => {
  const base = new URL("ocr/", document.baseURI).href;
  let worker;
  const load = src => new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => no(Error("четецът не се зареди"));
    document.head.append(s);
  });
  async function start() {
    if (!window.Tesseract) await load(base + "tesseract.min.js");
    const w = await Tesseract.createWorker("eng", 1, { workerPath: base + "worker.min.js", corePath: base.slice(0, -1), langPath: base.slice(0, -1), workerBlobURL: false });
    await w.setParameters({ tessedit_pageseg_mode: "11", user_defined_dpi: "300" });
    return w;
  }
  // Сива снимка с дълга страна до 2000 точки, завъртяна на turn × 90°.
  function gray(bmp, turn) {
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
    c.width = turn % 2 ? h : w; c.height = turn % 2 ? w : h;
    g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 2); g.drawImage(bmp, -w / 2, -h / 2, w, h);
    const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11;
    g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(d, 0, 0);
    return c;
  }
  // Черно-бяла според светлината около всяка точка: маха сенките и шарките на картата.
  function crisp(c) {
    const g = c.getContext("2d"), W = c.width, H = c.height, d = g.getImageData(0, 0, W, H), p = d.data, r = Math.max(8, Math.round(W / 60));
    const sum = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) for (let x = 0, row = 0; x < W; x++) { row += p[(y * W + x) * 4]; sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = Math.max(0, x - r), b = Math.min(W, x + r + 1), t = Math.max(0, y - r), u = Math.min(H, y + r + 1);
      const m = (sum[u * (W + 1) + b] - sum[t * (W + 1) + b] - sum[u * (W + 1) + a] + sum[t * (W + 1) + a]) / ((b - a) * (u - t));
      const i = (y * W + x) * 4; p[i] = p[i + 1] = p[i + 2] = p[i] < m * .82 ? 0 : 255;
    }
    g.putImageData(d, 0, 0);
    return c;
  }
  const dates = t => (t.match(/\d{2}\s?[.,/\- ]\s?\d{2}\s?[.,/\- ]\s?\d{4}/g) || []).length;
  window.popatnoOcr = async bytes => {
    const bmp = await createImageBitmap(new Blob([bytes]));
    worker ??= start();
    let w;
    try { w = await worker; } catch (e) { worker = null; throw e; }
    const read = async c => { const t = (await w.recognize(c)).data.text; c.width = c.height = 0; return t; };
    const out = [await read(gray(bmp, 0)), await read(crisp(gray(bmp, 0)))];
    // Нищо не прилича на документ: може снимката да е настрани.
    if (Math.max(...out.map(dates)) < 2) for (const t of [1, 3]) out.push(await read(gray(bmp, t)));
    bmp.close();
    return out.join("\f");
  };
})();
