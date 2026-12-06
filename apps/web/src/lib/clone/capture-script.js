/*
 * EdgePress site clone (3.8): what one page looks like, read inside the page itself.
 *
 * The same text runs in two places:
 *   - the clone command on the owner's computer (scripts/clone.mjs, Playwright `page.evaluate`), which returns it;
 *   - the cloud capture (Cloudflare Browser Run `addScriptTag`), which writes it into the page as
 *     <script type="application/json" id="__ep_capture"> so the returned HTML carries it.
 *
 * It only reads: no request is sent, nothing on the page changes except that one JSON element. Text is copied
 * exactly as shown. Scripts, trackers and the page's own forms' destinations are never copied.
 */
(function () {
  "use strict";
  var LIMIT = { sections: 40, html: 240000, css: 160000, baseCss: 120000, texts: 80, images: 60, items: 24, links: 400 };
  var SOCIAL = { "facebook.com": "facebook", "fb.com": "facebook", "instagram.com": "instagram", "linkedin.com": "linkedin", "youtube.com": "youtube", "youtu.be": "youtube", "twitter.com": "x", "x.com": "x", "tiktok.com": "tiktok", "wa.me": "whatsapp", "whatsapp.com": "whatsapp", "t.me": "telegram", "telegram.me": "telegram", "pinterest.com": "pinterest" };
  var TRACKERS = /googletagmanager|google-analytics|gtag\(|fbq\(|hotjar|clarity\.ms|segment\.com|mixpanel|doubleclick|facebook\.net|tiktok\.com\/i18n|yandex|matomo|plausible/i;

  function abs(u) { try { return u ? new URL(u, document.baseURI).href : ""; } catch { return ""; } }
  function css(el) { return window.getComputedStyle(el); }
  function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function textOf(el) { return clean(el && (el.innerText || el.textContent)); }
  function box(el) { var r = el.getBoundingClientRect(); return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) }; }
  function shown(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect(), s = css(el);
    return r.width > 1 && r.height > 1 && s.display !== "none" && s.visibility !== "hidden" && parseFloat(s.opacity || "1") > 0.05;
  }
  function hex(c) {
    var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c || "");
    if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.5)) return null;
    return "#" + [m[1], m[2], m[3]].map(function (x) { return ("0" + (+x).toString(16)).slice(-2); }).join("");
  }
  function luminance(h) {
    var n = [1, 3, 5].map(function (i) { return parseInt(h.slice(i, i + 2), 16) / 255; });
    return 0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2];
  }
  function bgColor(el) {
    for (var e = el; e && e !== document.documentElement; e = e.parentElement) { var h = hex(css(e).backgroundColor); if (h) return h; }
    return hex(css(document.body).backgroundColor) || hex(css(document.documentElement).backgroundColor) || "#ffffff";
  }
  function bgImage(el) { var m = /url\(["']?([^"')]+)["']?\)/.exec(css(el).backgroundImage || ""); return m && !/^data:/.test(m[1]) ? abs(m[1]) : ""; }
  function imgSrc(img) {
    var best = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || "", bestW = 0;
    var set = img.getAttribute("srcset") || img.getAttribute("data-srcset") || "";
    set.split(",").forEach(function (part) {
      var p = part.trim().split(/\s+/), w = parseInt(p[1] || "0", 10) || 0;
      if (p[0] && w > bestW) { bestW = w; best = p[0]; }
    });
    return /^data:/.test(best) ? "" : abs(best);
  }
  function tally(map, key, weight) { if (key) map[key] = (map[key] || 0) + weight; }
  function top(map, n) { return Object.keys(map).sort(function (a, b) { return map[b] - map[a]; }).slice(0, n || 1); }
  function firstFamily(f) { return clean(String(f || "").split(",")[0]).replace(/^["']|["']$/g, ""); }
  function isSameSite(u) { try { var h = new URL(u).hostname.replace(/^www\./, ""); return h === location.hostname.replace(/^www\./, ""); } catch { return false; } }
  function pathOf(u) { try { var x = new URL(u); return x.pathname + x.search; } catch { return ""; } }
  function socialOf(u) { try { var h = new URL(u).hostname.replace(/^www\.|^m\./, ""); for (var k in SOCIAL) if (h === k || h.slice(-k.length - 1) === "." + k) return SOCIAL[k]; } catch { /* not a URL */ } return ""; }
  function looksLikeButton(el) {
    var s = css(el);
    if (el.tagName === "BUTTON" || /\b(btn|button|cta)\b/i.test(el.className && el.className.baseVal === undefined ? el.className : "")) return true;
    var padded = parseFloat(s.paddingLeft) >= 10 && parseFloat(s.paddingTop) >= 5;
    return padded && (!!hex(s.backgroundColor) || parseFloat(s.borderTopWidth) >= 1);
  }

  // ─── design: colours, type, shape ───────────────────────────
  function readDesign() {
    var text = {}, bgs = {}, buttons = {}, headings = {}, radius = [], upper = 0, buttonCount = 0, shadows = 0, cards = 0;
    var all = document.body.querySelectorAll("*"), n = Math.min(all.length, 5000);
    for (var i = 0; i < n; i++) {
      var el = all[i];
      if (!shown(el)) continue;
      var s = css(el), r = el.getBoundingClientRect();
      tally(bgs, hex(s.backgroundColor), Math.min(r.width * r.height, 2e6) / 1000);
      var own = 0;
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += clean(c.textContent).length;
      if (own) tally(text, hex(s.color), own);
      if (/^H[1-3]$/.test(el.tagName)) tally(headings, hex(s.color), 1 + own);
      if ((el.tagName === "A" || el.tagName === "BUTTON") && looksLikeButton(el) && r.width < 480) {
        buttonCount++;
        tally(buttons, hex(s.backgroundColor) || hex(s.borderTopColor), 1);
        radius.push(parseFloat(s.borderTopLeftRadius) || 0);
        if (s.textTransform === "uppercase") upper++;
      }
      if (s.boxShadow && s.boxShadow !== "none" && r.width > 120 && r.height > 80) { shadows++; if (parseFloat(s.borderTopLeftRadius) > 0) cards++; }
    }
    var body = css(document.body), h1 = document.querySelector("h1") || document.querySelector("h2");
    radius.sort(function (a, b) { return a - b; });
    // Page width: the most common width of centred blocks.
    var widths = {};
    for (var j = 0; j < n; j++) {
      var e2 = all[j], s2 = css(e2);
      if (!shown(e2) || s2.marginLeft !== s2.marginRight || s2.marginLeft === "0px") continue;
      var w = Math.round(e2.getBoundingClientRect().width / 10) * 10;
      if (w >= 600 && w < window.innerWidth - 20) tally(widths, String(w), 1);
    }
    var fonts = [];
    try {
      for (var k = 0; k < document.styleSheets.length; k++) {
        var rules; try { rules = document.styleSheets[k].cssRules; } catch { continue; }
        for (var q = 0; rules && q < rules.length; q++) {
          var rule = rules[q];
          if (rule.type === 5) {
            var src = rule.style.getPropertyValue("src") || "", fam = firstFamily(rule.style.getPropertyValue("font-family"));
            var urls = []; src.replace(/url\(["']?([^"')]+)["']?\)/g, function (_m, u) { if (!/^data:/.test(u)) urls.push(abs(u)); return ""; });
            if (fam && urls.length) fonts.push({ family: fam, weight: rule.style.getPropertyValue("font-weight") || "400", style: rule.style.getPropertyValue("font-style") || "normal", urls: urls.slice(0, 4) });
          }
        }
      }
    } catch { /* unreadable sheets are skipped */ }
    return {
      text: top(text, 3), backgrounds: top(bgs, 5), buttons: top(buttons, 3), headings: top(headings, 2),
      bodyFont: firstFamily(body.fontFamily), displayFont: h1 ? firstFamily(css(h1).fontFamily) : "",
      baseSize: Math.round(parseFloat(body.fontSize) || 16), headingWeight: h1 ? css(h1).fontWeight : "700",
      buttonRadius: radius.length ? radius[Math.floor(radius.length / 2)] : 6, buttonUpper: buttonCount > 0 && upper / buttonCount > 0.5,
      cardShadows: shadows, cards: cards, container: Number(top(widths, 1)[0] || 0) || null,
      pageBg: bgColor(document.body), fonts: fonts.slice(0, 24),
    };
  }

  // ─── header, menu, footer, contact ─────────────────────────
  function findHeader() {
    // A <header> is the site's header only if it is a bar with links: a tall one without its own menu is the
    // page's first section (a "masthead" hero), and the menu bar is a <nav> next to it.
    var bar = function (el) { var r = el.getBoundingClientRect(); return r.top < 200 && r.height <= 360 && el.querySelectorAll("a").length >= 2; };
    var h = document.querySelector("header");
    if (h && shown(h) && bar(h)) return h;
    var nav = document.querySelector("nav");
    if (nav && shown(nav) && nav.getBoundingClientRect().top < 200) { for (var e = nav; e.parentElement && e.parentElement !== document.body; e = e.parentElement) { if (e.getBoundingClientRect().height > 360) break; if (e.getBoundingClientRect().width >= window.innerWidth - 40) return e; } return nav; }
    if (h && shown(h) && h.getBoundingClientRect().top < 200 && h.querySelector("nav")) return h;
    return null;
  }
  function readMenu(header) {
    var root = (header && (header.querySelector("nav") || header)) || document.querySelector("nav");
    if (!root) return [];
    var items = [], seen = {};
    var tops = root.querySelectorAll(":scope > ul > li, :scope > div > ul > li, :scope ul:not(ul ul) > li");
    if (tops.length) {
      Array.prototype.forEach.call(tops, function (li) {
        var a = li.querySelector("a"); if (!a) return;
        var label = textOf(a), href = abs(a.getAttribute("href"));
        if (!label || label.length > 40 || seen[label + href]) return;
        seen[label + href] = 1;
        var children = [];
        Array.prototype.forEach.call(li.querySelectorAll(":scope ul a"), function (c) { var l = textOf(c); if (l && l.length <= 50 && children.length < 12) children.push({ label: l, href: abs(c.getAttribute("href")) }); });
        items.push({ label: label, href: href, children: children });
      });
    } else {
      Array.prototype.forEach.call(root.querySelectorAll("a"), function (a) {
        var label = textOf(a), href = abs(a.getAttribute("href"));
        if (label && label.length <= 40 && !seen[label + href] && items.length < 12) { seen[label + href] = 1; items.push({ label: label, href: href, children: [] }); }
      });
    }
    return items.slice(0, 12);
  }
  function readLogo(header) {
    if (!header) return null;
    var cands = header.querySelectorAll("a img, a svg, img, svg");
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      if (!shown(el)) continue;
      var hint = ((el.getAttribute("class") || "") + " " + (el.getAttribute("alt") || "") + " " + (el.getAttribute("src") || "") + " " + ((el.closest("a") && el.closest("a").getAttribute("class")) || "")).toLowerCase();
      var r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 12 || r.height > 160) continue;
      if (i === 0 || /logo|brand/.test(hint)) {
        if (el.tagName.toLowerCase() === "svg") return { svg: el.outerHTML.slice(0, 60000), w: Math.round(r.width), h: Math.round(r.height) };
        return { src: imgSrc(el), alt: el.getAttribute("alt") || "", w: Math.round(r.width), h: Math.round(r.height) };
      }
    }
    return null;
  }
  function readHeader() {
    var h = findHeader();
    if (!h) return null;
    var s = css(h), menu = readMenu(h);
    var links = h.querySelectorAll("nav a, ul a"), inline = 0;
    Array.prototype.forEach.call(links, function (a) { if (shown(a)) inline++; });
    var logo = readLogo(h), logoBox = logo && h.querySelector("img, svg") ? h.querySelector("img, svg").getBoundingClientRect() : null;
    var centred = !!logoBox && Math.abs(logoBox.left + logoBox.width / 2 - window.innerWidth / 2) < 60;
    var overlay = (s.position === "fixed" || s.position === "absolute") && !hex(s.backgroundColor);
    // A thin bar above the main row: small text with phone, email or a short message.
    var bar = null, first = h.firstElementChild;
    if (first && h.children.length > 1 && first.getBoundingClientRect().height < 56 && textOf(first).length < 160) bar = { text: textOf(first), contact: !!first.querySelector('a[href^="tel:"], a[href^="mailto:"]'), social: !!Array.prototype.some.call(first.querySelectorAll("a"), function (a) { return !!socialOf(abs(a.getAttribute("href"))); }) };
    var cta = null;
    Array.prototype.forEach.call(h.querySelectorAll("a"), function (a) { if (!cta && looksLikeButton(a) && shown(a) && hex(css(a).backgroundColor)) cta = { label: textOf(a), href: abs(a.getAttribute("href")) }; });
    return {
      box: box(h), bg: bgColor(h), dark: luminance(bgColor(h)) < 0.4, overlay: overlay, sticky: s.position === "fixed" || s.position === "sticky",
      layout: centred ? "centered" : inline >= 3 ? "inline" : "drawer", menu: menu, logo: logo, topBar: bar, cta: cta,
    };
  }
  function readFooter() {
    var f = document.querySelector("footer");
    if (!f || !shown(f)) { var all = document.body.children; f = all[all.length - 1]; if (!f || f.querySelectorAll("a").length < 4) return null; }
    var columns = [];
    Array.prototype.forEach.call(f.querySelectorAll("h2, h3, h4, h5, h6, strong, .widget-title, .footer-title"), function (h) {
      var holder = h.parentElement, links = [];
      if (!holder) return;
      Array.prototype.forEach.call(holder.querySelectorAll("a"), function (a) { var l = textOf(a); if (l && l.length <= 50 && !socialOf(abs(a.getAttribute("href"))) && links.length < 12) links.push({ label: l, href: abs(a.getAttribute("href")) }); });
      if (links.length && columns.length < 4 && !columns.some(function (c) { return c.title === textOf(h); })) columns.push({ title: textOf(h).slice(0, 60), links: links });
    });
    var social = {};
    Array.prototype.forEach.call(document.querySelectorAll("a[href]"), function (a) { var u = abs(a.getAttribute("href")), k = socialOf(u); if (k && !social[k]) social[k] = u; });
    var copy = "";
    Array.prototype.forEach.call(f.querySelectorAll("p, div, span, small"), function (e) { var t = textOf(e); if (!copy && /©|copyright/i.test(t) && t.length < 200) copy = t; });
    return { box: box(f), bg: bgColor(f), dark: luminance(bgColor(f)) < 0.4, columns: columns, social: social, copyright: copy, text: textOf(f).slice(0, 600) };
  }
  function readContact() {
    var tel = document.querySelector('a[href^="tel:"]'), mail = document.querySelector('a[href^="mailto:"]'), addr = document.querySelector("address");
    return {
      phone: tel ? clean(textOf(tel) || tel.getAttribute("href").slice(4)) : "",
      email: mail ? decodeURIComponent(mail.getAttribute("href").slice(7).split("?")[0]) : "",
      address: addr ? textOf(addr).slice(0, 200) : "",
    };
  }

  // ─── sections ───────────────────────────────────────────────
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK|META|IFRAME|SVG|FOOTER|NAV|DIALOG)$/;
  // A <header> is skipped when it is (or holds) the site's header bar; a tall one with no menu of its own is the
  // page's first section (a "masthead" hero).
  function headerBar(c, header) { return c.tagName === "HEADER" && (!header || c === header || c.contains(header) || header.contains(c) || (c.getBoundingClientRect().height <= 360 && !!c.querySelector("nav"))); }
  function sectionRoots(header, footer) {
    var root = document.querySelector("main") || document.querySelector('[role="main"]') || document.body;
    // Single wrappers are opened until a level with several visible blocks.
    for (var depth = 0; depth < 8; depth++) {
      var kids = Array.prototype.filter.call(root.children, function (c) {
        if (SKIP.test(c.tagName) || headerBar(c, header) || !shown(c) || c === header || c === footer || (header && header.contains(c)) || (footer && footer.contains(c)) || (header && c.contains(header) && c.children.length < 2)) return false;
        // Pop-ups, cookie notices and chat bubbles are not part of the page.
        var pos = css(c).position, hint = (c.id + " " + (typeof c.className === "string" ? c.className : "")).toLowerCase();
        return pos !== "fixed" && !/cookie|consent|gdpr|popup|modal|chat-widget|intercom|crisp/.test(hint);
      });
      if (kids.length === 1 && kids[0].children.length) { root = kids[0]; continue; }
      if (kids.length > 1 || depth === 7) return kids.filter(function (c) { return c.getBoundingClientRect().height >= 32; });
      // The header sits inside the wrapper: take the wrapper's other children.
      var wrap = Array.prototype.find.call(root.children, function (c) { return header && c.contains(header) && c !== header; });
      if (wrap) { root = wrap; continue; }
      return kids;
    }
    return [];
  }
  function columnsOf(el) {
    // The widest descendant whose visible children sit side by side.
    var best = null;
    var walk = function (e, d) {
      if (d > 5 || best) return;
      var kids = Array.prototype.filter.call(e.children, shown);
      if (kids.length >= 2 && kids.length <= 6) {
        var rects = kids.map(function (k) { return k.getBoundingClientRect(); }), t0 = rects[0].top;
        var side = rects.every(function (r, i) { return Math.abs(r.top - t0) < 40 && (i === 0 || r.left >= rects[i - 1].right - 4 || r.right <= rects[i - 1].left + 4); });
        var wide = kids.reduce(function (a, k) { return a + k.getBoundingClientRect().width; }, 0) > e.getBoundingClientRect().width * 0.6;
        if (side && wide) { best = kids.map(function (k) { return Math.round(k.getBoundingClientRect().width); }); return; }
      }
      kids.forEach(function (k) { walk(k, d + 1); });
    };
    walk(el, 0);
    return best;
  }
  function signature(el) { return el.tagName + "." + String(el.getAttribute("class") || "").split(/\s+/).filter(function (c) { return c && !/active|current|show|is-|aos|animate|wow/.test(c); }).sort().join("."); }
  function repeated(el) {
    // Children of one parent that look alike (cards, team members, plans, logos, quotes).
    var best = null;
    Array.prototype.forEach.call(el.querySelectorAll("*"), function (p) {
      if (best && best.length >= p.children.length) return;
      var kids = Array.prototype.filter.call(p.children, shown);
      if (kids.length < 2) return;
      var sig = signature(kids[0]);
      if (kids.filter(function (k) { return signature(k) === sig; }).length >= Math.max(2, Math.ceil(kids.length * 0.75)) && kids.some(function (k) { return textOf(k) || k.querySelector("img"); })) best = kids;
    });
    if (!best) return [];
    return best.slice(0, LIMIT.items).map(function (k) {
      var h = k.querySelector("h1, h2, h3, h4, h5, h6, strong, b, .title");
      var img = k.querySelector("img"), a = k.querySelector("a[href]"), quote = k.querySelector("blockquote, q");
      var paras = Array.prototype.map.call(k.querySelectorAll("p, li"), textOf).filter(Boolean);
      var all = textOf(k);
      return {
        title: h ? textOf(h).slice(0, 200) : "", text: paras.join("\n").slice(0, 1200), all: all.slice(0, 1500),
        img: img && shown(img) ? { src: imgSrc(img), alt: img.getAttribute("alt") || "", w: Math.round(img.getBoundingClientRect().width), h: Math.round(img.getBoundingClientRect().height) } : (bgImage(k) ? { src: bgImage(k), alt: "", w: 0, h: 0 } : null),
        href: a ? abs(a.getAttribute("href")) : "", quote: quote ? textOf(quote).slice(0, 1200) : "",
        price: (/(?:[$€£¥₹﷼]|\b(?:usd|eur|cad|irr|toman|تومان|ریال))\s?\d[\d,.\s]*|\d[\d,.\s]*\s?(?:[$€£]|تومان|ریال)/i.exec(all) || [""])[0].trim(),
        list: Array.prototype.map.call(k.querySelectorAll("li"), textOf).filter(Boolean).slice(0, 12),
        button: (function () { var b = Array.prototype.find.call(k.querySelectorAll("a, button"), looksLikeButton); return b ? { label: textOf(b), href: abs(b.getAttribute("href")) } : null; })(),
        box: box(k),
      };
    });
  }
  function formOf(el) {
    var f = el.querySelector("form");
    if (!f) return null;
    var fields = [], sensitive = !!f.querySelector('input[type="password"], [autocomplete^="cc-"], input[name*="card" i], input[name*="cvv" i]');
    Array.prototype.forEach.call(f.querySelectorAll("input, textarea, select"), function (i) {
      var type = (i.getAttribute("type") || i.tagName).toLowerCase();
      if (/^(submit|button|reset|hidden|image)$/.test(type) || fields.length >= 30) return;
      var id = i.getAttribute("id"), lab = id && f.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
      var label = clean((lab && textOf(lab)) || (i.closest("label") && textOf(i.closest("label"))) || i.getAttribute("aria-label") || i.getAttribute("placeholder") || i.getAttribute("name") || type).replace(/\*$/, "").trim();
      fields.push({ name: i.getAttribute("name") || "", label: label.slice(0, 80), type: type, required: i.required, placeholder: i.getAttribute("placeholder") || "", options: i.tagName === "SELECT" ? Array.prototype.map.call(i.options, function (o) { return clean(o.text); }).filter(Boolean).slice(0, 50) : (type === "radio" ? [i.value] : undefined) });
    });
    var submit = f.querySelector('button, input[type="submit"]');
    return { sensitive: sensitive, fields: fields, submit: submit ? clean(textOf(submit) || submit.value) : "" };
  }
  function htmlOf(el) {
    var copy = el.cloneNode(true);
    Array.prototype.forEach.call(copy.querySelectorAll("script, noscript, template, link, meta, iframe:not([src*='youtube']):not([src*='vimeo']):not([src*='google.com/maps'])"), function (x) { x.remove(); });
    Array.prototype.forEach.call(copy.querySelectorAll("*"), function (x) {
      for (var i = x.attributes.length - 1; i >= 0; i--) {
        var a = x.attributes[i], n = a.name.toLowerCase();
        if (/^on/.test(n)) x.removeAttribute(a.name);
        else if (n === "src" || n === "href" || n === "poster" || n === "data-src" || n === "data-bg") { var v = a.value.trim(); if (/^javascript:/i.test(v)) x.removeAttribute(a.name); else if (v && !/^(#|mailto:|tel:|data:)/i.test(v)) x.setAttribute(a.name, abs(v)); }
        else if (n === "srcset" || n === "data-srcset") x.setAttribute(a.name, a.value.split(",").map(function (p) { var q = p.trim().split(/\s+/); q[0] = abs(q[0]); return q.join(" "); }).join(", "));
        else if (n === "style" && /url\(/.test(a.value)) x.setAttribute("style", a.value.replace(/url\(["']?([^"')]+)["']?\)/g, function (_m, u) { return 'url("' + abs(u) + '")'; }));
      }
      // Lazy images: show the real picture.
      if (x.tagName === "IMG" && !x.getAttribute("src") && x.getAttribute("data-src")) x.setAttribute("src", x.getAttribute("data-src"));
    });
    return copy.outerHTML.slice(0, LIMIT.html);
  }

  // CSS rules that style each section (and rules every section needs: variables, html/body, fonts, animations).
  function readCss(sections) {
    var per = sections.map(function () { return []; }), base = [], keyframes = {}, used = {}, size = sections.map(function () { return 0; }), baseSize = 0;
    function urlFix(t) { return t.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, function (_m, u) { return /^data:/.test(u) ? _m : 'url("' + abs(u) + '")'; }); }
    function add(i, t) { if (i < 0) { if (baseSize + t.length <= LIMIT.baseCss) { base.push(t); baseSize += t.length; } } else if (size[i] + t.length <= LIMIT.css) { per[i].push(t); size[i] += t.length; } }
    function visit(rules, wrap) {
      for (var r = 0; rules && r < rules.length; r++) {
        var rule = rules[r];
        if (rule.type === 4 || rule.type === 12) { var inner; try { inner = rule.cssRules; } catch { inner = null; } visit(inner, function (t) { return (wrap ? wrap : function (x) { return x; })((rule.type === 4 ? "@media " + (rule.conditionText || (rule.media && rule.media.mediaText) || "all") : "@supports " + rule.conditionText) + "{" + t + "}"); }); continue; }
        if (rule.type === 7) { keyframes[rule.name] = urlFix(rule.cssText); continue; }
        if (rule.type === 5) { add(-1, urlFix(rule.cssText)); continue; }
        if (rule.type !== 1) continue;
        var sel = rule.selectorText || "", text = urlFix(rule.cssText), wrapped = wrap ? wrap(text) : text;
        (rule.style.animationName || rule.style.animation || "").split(/[\s,]+/).forEach(function (n) { if (n) used[n] = 1; });
        if (/(^|,)\s*(:root|html|body|\*)(\s*,|\s*$|\s*[:[])/i.test(sel)) { add(-1, wrapped); continue; }
        var parts = sel.split(","), hit = {};
        for (var p = 0; p < parts.length; p++) {
          var plain = parts[p].replace(/::?(before|after|placeholder|selection|marker|first-line|first-letter|-webkit-[\w-]+|-moz-[\w-]+)\b(\([^)]*\))?/gi, "").replace(/:(hover|focus|focus-within|focus-visible|active|visited|checked|disabled|target)\b/gi, "").trim();
          if (!plain) continue;
          var found; try { found = document.querySelectorAll(plain); } catch { continue; }
          for (var f = 0; f < found.length && f < 400; f++) for (var s = 0; s < sections.length; s++) if (sections[s] === found[f] || sections[s].contains(found[f])) hit[s] = 1;
        }
        for (var k in hit) add(+k, wrapped);
      }
    }
    for (var i = 0; i < document.styleSheets.length; i++) {
      var sheet = document.styleSheets[i], rules;
      try { rules = sheet.cssRules; } catch { continue; } // another site's stylesheet the browser will not show us
      if (sheet.ownerNode && TRACKERS.test(sheet.ownerNode.textContent || "")) continue;
      visit(rules, null);
    }
    var frames = Object.keys(used).filter(function (n) { return keyframes[n]; }).map(function (n) { return keyframes[n]; }).join("");
    return { base: base.join("\n") + frames, sections: per.map(function (p) { return p.join("\n"); }) };
  }

  function readSections(header, footer) {
    var roots = sectionRoots(header, footer).slice(0, LIMIT.sections);
    var cssOut = readCss(roots);
    var list = roots.map(function (el, i) {
      var headings = Array.prototype.map.call(el.querySelectorAll("h1, h2, h3, h4, h5, h6"), function (h) { return { level: +h.tagName[1], text: textOf(h).slice(0, 300), size: Math.round(parseFloat(css(h).fontSize)) }; }).filter(function (h) { return h.text; }).slice(0, 30);
      // Many templates set their big titles in <div>s: short text at heading size counts as a heading (3.9).
      if (!headings.some(function (h) { return h.level <= 3; })) {
        Array.prototype.forEach.call(el.querySelectorAll("div, p, span, strong"), function (d) {
          if (headings.length >= 30 || d.children.length || !shown(d)) return;
          var t = textOf(d), size = parseFloat(css(d).fontSize) || 0;
          if (t && t.length <= 120 && size >= 30) headings.push({ level: size >= 40 ? 1 : 2, text: t.slice(0, 300), size: Math.round(size) });
        });
        headings.sort(function (a, b) { return a.level - b.level; });
      }
      var texts = Array.prototype.map.call(el.querySelectorAll("p, li, blockquote, figcaption, dd"), function (p) { return textOf(p); }).filter(function (t) { return t && t.length > 1; }).slice(0, LIMIT.texts);
      var images = [];
      Array.prototype.forEach.call(el.querySelectorAll("img, picture source"), function (img) {
        if (img.tagName !== "IMG" || !shown(img)) return;
        var src = imgSrc(img); if (!src || images.length >= LIMIT.images) return;
        var r = img.getBoundingClientRect();
        images.push({ src: src, alt: img.getAttribute("alt") || "", w: Math.round(r.width), h: Math.round(r.height) });
      });
      var bgs = [bgImage(el)];
      Array.prototype.forEach.call(el.querySelectorAll("*"), function (c) { if (bgs.length < 12) { var b = bgImage(c); if (b) bgs.push(b); } });
      var buttons = [], links = [];
      Array.prototype.forEach.call(el.querySelectorAll("a[href], button"), function (a) {
        if (!shown(a)) return;
        var item = { label: textOf(a).slice(0, 80), href: a.tagName === "A" ? abs(a.getAttribute("href")) : "" };
        if (!item.label) return;
        if (looksLikeButton(a)) { if (buttons.length < 6) buttons.push({ label: item.label, href: item.href, filled: !!hex(css(a).backgroundColor) }); }
        else if (links.length < 30) links.push(item);
      });
      var frames = Array.prototype.map.call(el.querySelectorAll("iframe[src], video"), function (f) { return { tag: f.tagName.toLowerCase(), src: abs(f.getAttribute("src") || (f.querySelector("source") && f.querySelector("source").getAttribute("src")) || ""), poster: f.getAttribute("poster") ? abs(f.getAttribute("poster")) : "" }; }).filter(function (f) { return f.src; }).slice(0, 6);
      // Closed answers are not on screen: read from the text itself.
      var faq = Array.prototype.map.call(el.querySelectorAll("details"), function (d) { var s = d.querySelector("summary"), q = clean(s && s.textContent); return { q: q, a: clean(d.textContent).slice(q.length).trim() }; }).filter(function (x) { return x.q; }).slice(0, 30);
      var s = css(el);
      return {
        index: i, tag: el.tagName.toLowerCase(), id: el.id || "", box: box(el),
        bg: bgColor(el), bgImage: bgs.filter(Boolean)[0] || "", bgImages: bgs.filter(Boolean),
        dark: luminance(bgColor(el)) < 0.4, align: s.textAlign, headings: headings, texts: texts, images: images,
        buttons: buttons, links: links, items: repeated(el), columns: columnsOf(el), frames: frames, faq: faq, form: formOf(el),
        textLength: textOf(el).length, html: htmlOf(el), css: cssOut.sections[i] || "",
      };
    });
    return { list: list, base: cssOut.base };
  }

  function readMeta() {
    var m = function (sel, attr) { var e = document.querySelector(sel); return e ? clean(e.getAttribute(attr || "content")) : ""; };
    return {
      url: location.href, title: clean(document.title), description: m('meta[name="description"]'), lang: document.documentElement.lang || "",
      dir: document.documentElement.dir || css(document.documentElement).direction || "ltr", canonical: m('link[rel="canonical"]', "href") ? abs(m('link[rel="canonical"]', "href")) : "",
      ogImage: m('meta[property="og:image"]') ? abs(m('meta[property="og:image"]')) : "", icon: (function () { var l = document.querySelector('link[rel~="icon"]'); return l ? abs(l.getAttribute("href")) : abs("/favicon.ico"); })(),
      robots: m('meta[name="robots"]'), generator: m('meta[name="generator"]'),
      viewport: { w: window.innerWidth, h: window.innerHeight }, height: Math.round(document.documentElement.scrollHeight),
    };
  }
  function readLinks() {
    var out = [], seen = {};
    Array.prototype.forEach.call(document.querySelectorAll("a[href]"), function (a) {
      var u = abs(a.getAttribute("href")).split("#")[0];
      if (u && isSameSite(u) && !seen[u] && out.length < LIMIT.links && !/\.(jpe?g|png|gif|webp|svg|pdf|zip|docx?|xlsx?|mp4|mp3)(\?|$)/i.test(u) && !/\/(wp-admin|wp-login|cart|checkout|my-account|login|logout|signin|signup|account)\b/i.test(pathOf(u))) { seen[u] = 1; out.push(u); }
    });
    return out;
  }

  var header = findHeader(), footerEl = document.querySelector("footer");
  var read = readSections(header, footerEl);
  var result = {
    version: 1, capturedAt: new Date().toISOString(), meta: readMeta(), design: readDesign(), header: readHeader(), footer: readFooter(),
    contact: readContact(), sections: read.list, baseCss: read.base, links: readLinks(),
    trackers: Array.prototype.some.call(document.scripts, function (s) { return TRACKERS.test(s.src || s.textContent || ""); }),
  };
  try {
    var out = document.getElementById("__ep_capture") || document.createElement("script");
    out.type = "application/json"; out.id = "__ep_capture";
    out.textContent = JSON.stringify(result).replace(/</g, "\\u003c");
    document.documentElement.appendChild(out);
  } catch { /* the CLI reads the return value */ }
  return result;
})();
