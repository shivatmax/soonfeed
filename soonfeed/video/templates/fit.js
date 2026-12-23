/* Text must fit: each page finds the largest size at which everything is inside the safe area, or says it can't. */
(function () {
  var MIN = 0.6, MAX = document.documentElement.classList.contains("s-9x16") ? 1.45 : 1.3;
  function overflows(page) {
    var box = page.querySelector(".inner"), safe = box.getBoundingClientRect();
    if (box.scrollHeight > box.clientHeight + 4 || box.scrollWidth > box.clientWidth + 1) return true;
    /* a centred column that is too tall spills out of both ends, which scrollHeight does not count at the top */
    var main = box.querySelector(".main");
    if (main) {
      var m = main.getBoundingClientRect(), all = main.querySelectorAll("*");
      for (var k = 0; k < all.length; k++) {
        if (all[k].closest(".frame")) continue;
        var b = all[k].getBoundingClientRect();
        if (b.height && (b.top < m.top - 2 || b.bottom > m.bottom + 2)) return true;
      }
    }
    var texts = box.querySelectorAll("[data-text]");
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i], r = t.getBoundingClientRect();
      if (t.scrollWidth > t.clientWidth + 1 && t.clientWidth) return true;
      if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) return true;
    }
    var pics = box.querySelectorAll(".shot");
    var least = box.querySelector(".shots.two") ? 0.2 : 0.34;  /* two pictures one above the other share the room */
    for (var j = 0; j < pics.length; j++) if (pics[j].clientHeight < safe.height * least) return true;
    return false;
  }
  function frames(page) {
    /* each picture's frame takes the picture's own shape inside its space: nothing is cropped or letterboxed */
    page.querySelectorAll(".shot").forEach(function (shot) {
      var img = shot.querySelector("img"), frame = shot.querySelector(".frame");
      if (!img || !img.naturalWidth) return;
      var bar = frame.querySelector(".bar"), barH = bar ? bar.offsetHeight : 0, c = getComputedStyle(frame);
      var aw = shot.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight);
      var ah = shot.clientHeight - barH - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom);
      var k = Math.min(aw / img.naturalWidth, ah / img.naturalHeight);
      img.style.width = Math.floor(img.naturalWidth * k) + "px";
      img.style.height = Math.floor(img.naturalHeight * k) + "px";
      /* one picture on its own: close the gap above and below it, so the words sit with it */
      if (!shot.closest(".col")) { shot.style.flex = "none"; shot.style.width = "100%"; shot.style.height = frame.offsetHeight + "px"; shot.parentElement.style.flex = "none"; }
    });
  }
  function tooBig(page) {
    page.querySelectorAll(".shot img").forEach(function (i) { i.style.width = "0px"; i.style.height = "0px"; });
    page.querySelectorAll(".shot").forEach(function (s) { s.style.flex = ""; s.style.height = ""; s.style.width = ""; s.parentElement.style.flex = ""; });
    return overflows(page);
  }
  window.fit = function () {
    var bad = [];
    document.querySelectorAll(".page").forEach(function (page, n) {
      var lo = MIN, hi = +page.dataset.max || MAX;
      page.style.setProperty("--fit", hi);
      if (tooBig(page)) {
        page.style.setProperty("--fit", lo);
        if (tooBig(page)) bad.push(n + 1);
        else {
          for (var i = 0; i < 8; i++) {
            var mid = (lo + hi) / 2;
            page.style.setProperty("--fit", mid);
            if (tooBig(page)) hi = mid; else lo = mid;
          }
          page.style.setProperty("--fit", lo);
        }
      }
      frames(page);
      page.querySelectorAll(".shot img").forEach(function (i) { if (i.naturalWidth && i.offsetWidth < Math.min(160, i.naturalWidth) && bad.indexOf(n + 1) < 0) bad.push(n + 1); });
    });
    return bad;
  };
  /* What a reader would trip over, measured after fitting. Python words it. */
  window.check = function () {
    var found = [], canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    canvas.canvas.width = canvas.canvas.height = 1;
    function paint(colors) {
      canvas.clearRect(0, 0, 1, 1);
      colors.forEach(function (c) { canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); });
      var d = canvas.getImageData(0, 0, 1, 1).data;
      return [0, 1, 2].map(function (i) { var v = d[i] / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    }
    function light(rgb) { return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]; }
    function contrast(el) {
      var under = [];
      for (var p = el; p; p = p.parentElement) under.unshift(getComputedStyle(p).backgroundColor);
      var a = light(paint(under)), b = light(paint(under.concat(getComputedStyle(el).color)));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }
    document.querySelectorAll(".page").forEach(function (page, n) {
      var all = page.getBoundingClientRect(), words = [], solid = [];
      function add(kind, value) {
        var had = found.filter(function (f) { return f.page === n + 1 && f.kind === kind; })[0];
        if (!had) found.push({ page: n + 1, kind: kind, value: value });
        else if (value < had.value) had.value = value;
      }
      page.querySelectorAll("[data-text], .brand, .pageno").forEach(function (block) {
        var walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), node;
        while ((node = walk.nextNode())) {
          if (!node.textContent.trim()) continue;
          var el = node.parentElement, style = getComputedStyle(el), size = parseFloat(style.fontSize), range = document.createRange();
          range.selectNodeContents(node);
          /* the line's own height: a big font's box reaches well past what it draws */
          Array.from(range.getClientRects()).forEach(function (r) {
            var h = Math.min(r.height, parseFloat(style.lineHeight) || r.height), top = r.top + (r.height - h) / 2;
            words.push({ block: block, r: { left: r.left, right: r.right, width: r.width, height: h, top: top, bottom: top + h } });
          });
          if (!block.matches(".brand, .pageno")) add("size", size);
          var ratio = contrast(el);
          if (ratio < (size >= 100 ? 2 : size >= 48 ? 3 : 4.5)) add("contrast", ratio);
        }
      });
      words.forEach(function (a, i) {
        var r = a.r, near = all.width * 0.04;
        if (r.left - all.left < near || all.right - r.right < near || r.top - all.top < near || all.bottom - r.bottom < near) add("edge", 0);
        words.slice(i + 1).forEach(function (b) {
          if (a.block === b.block || a.block.contains(b.block) || b.block.contains(a.block)) return;
          var x = Math.min(r.right, b.r.right) - Math.max(r.left, b.r.left), y = Math.min(r.bottom, b.r.bottom) - Math.max(r.top, b.r.top);
          if (x > 4 && y > 0.2 * Math.min(r.height, b.r.height)) add("overlap", 0);
        });
      });
      page.querySelectorAll(".frame, .rule, .quote-mark, .checks svg, .arrow, .cta, .stage, .num").forEach(function (el) { solid.push(el.getBoundingClientRect()); });
      var spans = words.map(function (w) { return w.r; }).concat(solid).sort(function (a, b) { return a.top - b.top; });
      var at = all.top, gap = 0;
      spans.forEach(function (r) { gap = Math.max(gap, r.top - at); at = Math.max(at, r.bottom); });
      gap = Math.max(gap, all.bottom - at);
      if (gap > all.height * 0.4) add("empty", 0);
    });
    return found;
  };
  window.ready = async function () {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).map(function (i) { return i.src ? i.decode().catch(function () {}) : null; }));
    window.tooLong = window.fit();
    if (window.parent !== window) window.parent.postMessage({ soonfeed: "fit", bad: window.tooLong }, "*");
    return window.tooLong;
  };
  window.addEventListener("load", function () { if (window.parent !== window) window.ready(); });
})();
