/* The video's clock. seek(t) puts every element where it belongs at second t, so any frame can be drawn again exactly. */
(function () {
  var scenes = [];
  function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function out(p) { return p >= 1 ? 1 : 1 - Math.pow(2, -9 * p); }
  window.setup = function (timeline) {
    var pages = document.querySelectorAll(".page");
    scenes = timeline.map(function (s, i) { return { s: s, el: pages[i] }; });
  };
  window.seek = async function (t, clip) {
    var sig = [];
    var waiting = null;
    scenes.forEach(function (x, i) {
      var s = x.s, last = i === scenes.length - 1;
      var on = t >= s.start && (t < s.end || last);
      x.el.style.visibility = on ? "visible" : "hidden";
      if (!on) return;
      var local = t - s.start, len = s.end - s.start;
      var leave = last ? 1 : clamp((s.end - t) / 0.2);
      sig.push(i, leave.toFixed(2));
      x.el.querySelector(".main").style.opacity = leave;
      var cap = x.el.querySelector(".cap");
      x.el.querySelectorAll(".a").forEach(function (el) {
        var p = out(clamp((local - +el.dataset.d) / +(el.dataset.len || 0.6)));
        var show = clamp(p * 1.25) * (el === cap ? leave : 1);
        var move = ((1 - p) * +(el.dataset.y === undefined ? 44 : el.dataset.y)).toFixed(2);
        el.style.opacity = show.toFixed(3);
        el.style.transform = el.classList.contains("rule") ? "scaleX(" + p.toFixed(3) + ")" : "translateY(" + move + "px)";
        if (el.classList.contains("rule")) el.style.transformOrigin = "left";
        sig.push(show.toFixed(3), move);
      });
      if (s.zoom) {
        /* the whole frame grows from a little smaller to its full size, so nothing is ever cropped */
        var k = (0.95 + 0.05 * clamp(local / len)).toFixed(5);
        x.el.querySelectorAll(".shot .frame").forEach(function (f) { f.style.transform = "scale(" + k + ")"; });
        sig.push(k);
      }
      if (clip) {
        var img = x.el.querySelector("img[data-clip]");
        if (img) { img.src = clip; waiting = img.decode().catch(function () {}); sig.push(t.toFixed(3)); }
      }
    });
    if (waiting) await waiting;
    return sig.join(",");
  };
})();
