// Tiny DOM helpers: every value goes in as text or a whitelisted attribute. No HTML strings anywhere.
(function (root) {
  "use strict";
  const SVGNS = "http://www.w3.org/2000/svg";
  // Also allowed: the two Google Maps logo files shipped in img/ (exact names, nothing else on this site is loaded as an image).
  const SAFE_URL = /^(https:\/\/|mailto:|#|[a-z0-9._-]+\.html(#[a-z0-9-]*)?$|blob:|\/img\/GoogleMaps_Logo_(Gray|White)\.svg$)/i;
  // Only these attributes can be set; anything else (event handlers, inline styles, frames) throws.
  const ATTRS = new Set(["id", "href", "src", "rel", "target", "type", "name", "value", "checked", "for", "role", "tabindex",
    "hidden", "placeholder", "autocomplete", "inputmode", "min", "max", "step", "maxlength", "download", "title", "lang",
    "data-v", "aria-label", "aria-labelledby", "aria-describedby", "aria-hidden", "aria-live", "aria-busy", "aria-invalid",
    "aria-expanded", "aria-controls", "aria-current", "aria-pressed", "disabled", "required", "open", "colspan", "translate", "alt", "width", "height"]);

  function setAttrs(el, attrs) {
    for (const k of Object.keys(attrs || {})) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === "on") { for (const ev of Object.keys(v)) el.addEventListener(ev, v[ev]); continue; }
      if (k === "class") { el.setAttribute("class", v); continue; }
      if ((k === "href" || k === "src") && !SAFE_URL.test(String(v))) throw new Error("unsafe url");
      if (!ATTRS.has(k)) throw new Error("attribute not allowed: " + k);
      el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  function add(el, kids) {
    for (const c of kids) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) add(el, c);
      else if (typeof c === "string" || typeof c === "number") el.appendChild(document.createTextNode(String(c)));
      else el.appendChild(c);
    }
    return el;
  }
  function h(tag, attrs) {
    const el = document.createElement(tag);
    setAttrs(el, attrs);
    return add(el, Array.prototype.slice.call(arguments, 2));
  }
  function s(tag, attrs) {
    const el = document.createElementNS(SVGNS, tag);
    for (const k of Object.keys(attrs || {})) el.setAttribute(k, String(attrs[k]));
    return add(el, Array.prototype.slice.call(arguments, 2));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  root.OTR = root.OTR || {};
  root.OTR.dom = { h, s, clear, add };
})(window);
