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
    for (var j = 0; j < pics.length; j++) if (pics[j].clientHeight < safe.height * 0.34) return true;
    return false;
  }
  function frames(page) {
    /* each picture's frame takes the picture's own shape inside its space: nothing is cropped or letterboxed */
    page.querySelectorAll(".shot").forEach(function (shot) {
      var img = shot.querySelector("img"), frame = shot.querySelector(".frame");
      if (!img || !img.naturalWidth) return;
      var bar = frame.querySelector(".bar"), barH = bar ? bar.offsetHeight : 0;
      var aw = shot.clientWidth, ah = shot.clientHeight - barH;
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
  window.ready = async function () {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).map(function (i) { return i.src ? i.decode().catch(function () {}) : null; }));
    window.tooLong = window.fit();
    if (window.parent !== window) window.parent.postMessage({ soonfeed: "fit", bad: window.tooLong }, "*");
    return window.tooLong;
  };
  window.addEventListener("load", function () { if (window.parent !== window) window.ready(); });
})();
