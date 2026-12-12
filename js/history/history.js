/* NL2Geometry 构造历史：快照栈、撤销重做与拖动手势 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoHistory = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';

  function defaultEqual(a, b) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (err) {
      return a === b;
    }
  }

  function create(options) {
    const config = options || {};
    const limit = Number.isFinite(config.limit) && config.limit > 0 ? config.limit : 80;
    const equal = typeof config.equal === 'function' ? config.equal : defaultEqual;
    let stack = [];
    let index = -1;
    let gesture = null;

    const emit = () => {
      if (typeof config.onChange === 'function') {
        try {
          config.onChange();
        } catch (err) {
          /* 历史通知不应影响几何状态 */
        }
      }
    };

    const entry = (label, snapshot) => ({
      label: label || '构造操作',
      time: Date.now(),
      snapshot
    });

    const api = {
      init(snapshot) {
        stack = snapshot ? [entry('初始状态', snapshot)] : [];
        index = stack.length - 1;
        gesture = null;
        emit();
        return api.state();
      },

      push(label, snapshot) {
        if (!snapshot) return false;
        const current = stack[index];
        if (current && equal(current.snapshot, snapshot)) return false;
        stack = stack.slice(0, index + 1);
        stack.push(entry(label, snapshot));
        if (stack.length > limit) stack.shift();
        index = stack.length - 1;
        emit();
        return true;
      },

      undo() {
        if (index <= 0) return null;
        index--;
        return {
          index,
          label: stack[index].label,
          snapshot: stack[index].snapshot
        };
      },

      redo() {
        if (index < 0 || index >= stack.length - 1) return null;
        index++;
        return {
          index,
          label: stack[index].label,
          snapshot: stack[index].snapshot
        };
      },

      goTo(target) {
        const next = Number(target);
        if (!Number.isInteger(next) || next < 0 || next >= stack.length) return null;
        index = next;
        return {
          index,
          label: stack[index].label,
          snapshot: stack[index].snapshot
        };
      },

      beginGesture(snapshot) {
        if (!gesture && snapshot) gesture = snapshot;
      },

      pendingGesture() {
        return gesture;
      },

      clearGesture() {
        gesture = null;
      },

      canUndo() {
        return index > 0;
      },

      canRedo() {
        return index >= 0 && index < stack.length - 1;
      },

      state() {
        return {
          index,
          count: stack.length,
          items: stack.map((item, i) => ({
            index: i,
            label: item.label,
            time: item.time
          }))
        };
      }
    };

    return api;
  }

  return { VERSION, create };
});
