/* NL2Geometry 本地存储与文件下载：自动保存、读取与通用下载工具 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoStorage = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';

  function safeFilename(name) {
    const value = String(name || 'geometry').replace(/[\\/:*?"<>|]+/g, '_').trim();
    return value || 'geometry';
  }

  function downloadText(filename, text, mime) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  }

  function createAutosave(options) {
    const config = options || {};
    const key = config.key || 'nl2geometry.autosave.v2';
    const delay = Number.isFinite(config.delay) ? config.delay : 600;
    let timer = null;
    let pending = false;

    const report = (err) => {
      if (typeof config.onError === 'function') {
        try {
          config.onError(err);
        } catch (ignored) {
          /* 存储错误不应影响主流程 */
        }
      }
    };

    const api = {
      key,

      read() {
        try {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw) : null;
        } catch (err) {
          report(err);
          return null;
        }
      },

      write(payload) {
        try {
          localStorage.setItem(key, JSON.stringify(payload));
          return true;
        } catch (err) {
          report(err);
          return false;
        }
      },

      saveNow() {
        pending = false;
        const payload = typeof config.build === 'function' ? config.build() : null;
        if (!payload) return false;
        return api.write(payload);
      },

      schedule() {
        pending = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          api.saveNow();
        }, delay);
      },

      /* 页面隐藏/卸载前立即落盘尚未保存的自动保存内容（仅在有挂起修改时写入）。 */
      flush() {
        if (!pending) return false;
        if (timer) clearTimeout(timer);
        timer = null;
        return api.saveNow();
      },

      cancel() {
        if (timer) clearTimeout(timer);
        timer = null;
        pending = false;
      },

      clear() {
        api.cancel();
        try {
          localStorage.removeItem(key);
          return true;
        } catch (err) {
          report(err);
          return false;
        }
      }
    };

    return api;
  }

  return {
    VERSION,
    safeFilename,
    downloadText,
    createAutosave
  };
});
