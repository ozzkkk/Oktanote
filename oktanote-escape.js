/* Oktanote v12.9.40 — HTML metin ve öznitelik kaçışı */
(function (root) {
  'use strict';
  root.OktanoteEscape = function (value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  };
})(window);
