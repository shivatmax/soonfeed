/* The video's clock. seek(t) puts every element where it belongs at second t, so any frame can be drawn again exactly. */
(function () {
  var scenes = [];
  function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function out(p) { return p >= 1 ? 1 : 1 - Math.pow(2, -9 * p); }
  window.setup = function (timeline) {
    var pages = document.querySelectorAll(".page");
    scenes = timeline.map(function (s, i) { return { s: s, el: pages[i] }; });
  };
  /* where the clip of scene i sits in the frame, in whole even pixels */
  window.clipBox = function (i) {
    var r = scenes[i].el.querySelector(".shot .frame").getBoundingClientRect();
    return [Math.ceil(r.left), Math.ceil(r.top), Math.floor(r.width / 2 - 1) * 2, Math.floor(r.height / 2 - 1) * 2];
  };
  /* zoom the clip inside its frame and draw the click ring */
  function aim(img, cam) {
    var w = img.offsetWidth, h = img.offsetHeight, z = cam.z;
    img.style.transformOrigin = "0 0";
    img.style.transform = "translate(" + ((0.5 - cam.x * z) * w).toFixed(2) + "px," + ((0.5 - cam.y * z) * h).toFixed(2) + "px) scale(" + z + ")";
    var ring = img.parentElement.querySelector(".ring");
    if (!ring) { ring = img.parentElement.appendChild(document.createElement("i")); ring.className = "ring"; }
    ring.style.display = cam.ring ? "block" : "none";
    if (!cam.ring) return;
    var p = cam.ring[2], size = w * (0.03 + 0.05 * out(p));
    ring.style.width = ring.style.height = size.toFixed(2) + "px";
    ring.style.left = (((cam.ring[0] - cam.x) * z + 0.5) * w - size / 2).toFixed(2) + "px";
    ring.style.top = (((cam.ring[1] - cam.y) * z + 0.5) * h - size / 2).toFixed(2) + "px";
    ring.style.opacity = (1 - p * p * p).toFixed(3);
  }
  /* the group of words being said, with the current one marked; it leaves soon after the last word */
  function follow(cap, local, sig) {
    var groups = cap.querySelectorAll(".grp"), g = 0, w = 0, gone = 1;
    groups.forEach(function (el, i) { if (+el.firstElementChild.dataset.t <= local) g = i; });
    groups.forEach(function (el, i) {
      el.style.visibility = i === g ? "inherit" : "hidden";
      var words = el.querySelectorAll(".cw");
      if (i !== g) return;
      words.forEach(function (x, k) { if (+x.dataset.t <= local) w = k; });
      words.forEach(function (x, k) { x.classList.toggle("on", k === w); });
      gone = i === groups.length - 1 ? 1 - clamp((local - +words[words.length - 1].dataset.t - 1.2) / 0.3) : 1;
      el.style.opacity = gone.toFixed(2);
    });
    sig.push(g, w, gone.toFixed(2));
  }
  window.seek = async function (t, clip, cam) {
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
      var main = x.el.querySelector(".main");
      main.style.opacity = leave;
      if (i === 0) {
        /* the first frame is the poster: every word is there from the start, and the movement is a gentle push in */
        var push = (0.965 + 0.035 * out(clamp(local / 1.4))).toFixed(4);
        main.style.transform = "scale(" + push + ")";
        sig.push(push);
      }
      var cap = x.el.querySelector(".cap");
      x.el.querySelectorAll(".a").forEach(function (el) {
        var p = out(clamp((local - +el.dataset.d) / +(el.dataset.len || 0.6)));
        if (i === 0) p = el.classList.contains("rule") ? 0.45 + 0.55 * out(clamp(local / 0.9)) : 1;
        var show = (i === 0 ? 1 : clamp(p * 1.25)) * (el === cap ? leave : 1);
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
      if (cap && cap.classList.contains("follow")) follow(cap, local, sig);
      if (clip) {
        var img = x.el.querySelector("img[data-clip]");
        if (img) { img.src = clip; waiting = img.decode().catch(function () {}); sig.push(t.toFixed(3)); if (cam) aim(img, cam); }
      }
    });
    if (waiting) await waiting;
    return sig.join(",");
  };
})();
