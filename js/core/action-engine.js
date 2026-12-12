/* NL2Geometry 统一 Action 执行引擎：注册、批量执行、原子回滚与结果汇总 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GeoActionEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '1.0.0';

  class ActionExecutionError extends Error {
    constructor(message, action) {
      super(message);
      this.name = 'ActionExecutionError';
      this.action = action || null;
    }
  }

  function actionLabel(action) {
    if (!action || typeof action !== 'object') return '操作';
    return action.raw || action.command || action.type || '操作';
  }

  function create(options) {
    const config = options || {};
    const registry = new Map();
    const metadata = new Map();

    const engine = {
      register(type, handler, meta) {
        if (!type || typeof type !== 'string') {
          throw new ActionExecutionError('Action 类型必须是非空字符串');
        }
        if (typeof handler !== 'function') {
          throw new ActionExecutionError(`Action「${type}」的处理器必须是函数`);
        }
        registry.set(type, handler);
        metadata.set(type, Object.assign({ type }, meta || {}));
        return engine;
      },

      registerMany(map, meta) {
        if (!map || typeof map !== 'object') return engine;
        for (const [type, handler] of Object.entries(map)) {
          if (typeof handler === 'function') engine.register(type, handler, meta);
        }
        return engine;
      },

      has(type) {
        return registry.has(type);
      },

      types() {
        return [...registry.keys()];
      },

      metadata(type) {
        return metadata.get(type) || null;
      },

      validate(action) {
        if (!action || typeof action !== 'object' || Array.isArray(action)) {
          return { ok: false, error: 'Action 必须是对象' };
        }
        if (!action.type || typeof action.type !== 'string') {
          return { ok: false, error: 'Action 缺少 type' };
        }
        const handler = registry.get(action.type);
        if (!handler) return { ok: false, error: `未知 Action 类型：${action.type}` };
        return { ok: true, handler };
      },

      preflight(actions, context) {
        const list = actions == null ? [] : (Array.isArray(actions) ? actions.slice() : [actions]);
        const schema = config.schema;
        if (!schema || typeof schema.validateBatch !== 'function') {
          return {
            ok: false,
            total: list.length,
            errors: [{ index: 0, line: 'Action', error: '未配置 Action Schema，拒绝执行' }]
          };
        }
        let ctx = context;
        try {
          if (typeof ctx === 'function') ctx = ctx();
        } catch (err) {
          return {
            ok: false,
            total: list.length,
            errors: [{
              index: 0,
              line: 'Schema',
              error: 'Action Schema 上下文获取失败：' + (err && err.message ? err.message : String(err))
            }]
          };
        }
        let schemaResult;
        try {
          schemaResult = schema.validateBatch(list, ctx);
        } catch (err) {
          return {
            ok: false,
            total: list.length,
            errors: [{
              index: 0,
              line: 'Schema',
              error: 'Action Schema 预验证异常：' + (err && err.message ? err.message : String(err))
            }]
          };
        }
        const errors = (schemaResult.errors || []).map((item) => Object.assign({}, item));
        list.forEach((action, index) => {
          const checked = engine.validate(action);
          if (!checked.ok) {
            errors.push({
              index,
              line: actionLabel(action),
              error: checked.error,
              action: action || null
            });
          }
        });
        errors.sort((a, b) => (a.index || 0) - (b.index || 0));
        return { ok: errors.length === 0, errors, total: list.length };
      },

      validateBatch(actions, context) {
        return engine.preflight(actions, context);
      },

      execute(actions, runOptions) {
        const run = Object.assign({}, config, runOptions || {});
        const list = actions == null ? [] : (Array.isArray(actions) ? actions.slice() : [actions]);
        const atomic = run.atomic === undefined ? config.atomic !== false : run.atomic !== false;
        const checkedBatch = engine.preflight(list, run.context);
        if (!checkedBatch.ok) {
          return {
            version: VERSION,
            validated: false,
            preflight: true,
            added: [],
            errors: checkedBatch.errors,
            results: [],
            rolledBack: false,
            executed: 0,
            total: list.length,
            atomic
          };
        }

        const before = typeof run.snapshot === 'function' ? run.snapshot() : null;
        const added = [];
        const errors = [];
        const results = [];
        let rolledBack = false;

        const rollback = (index) => {
          if (!before || typeof run.restore !== 'function') return false;
          try {
            run.restore(before);
            return true;
          } catch (err) {
            errors.push({
              index,
              line: '回滚',
              error: 'Action 回滚失败：' + (err && err.message ? err.message : String(err)),
              action: list[index] || null
            });
            return false;
          }
        };

        for (let i = 0; i < list.length; i++) {
          const action = list[i];
          const checked = engine.validate(action);
          if (!checked.ok) {
            errors.push({
              index: i,
              line: actionLabel(action),
              error: checked.error,
              action
            });
            if (atomic) {
              rolledBack = rollback(i);
              break;
            }
            continue;
          }

          let result;
          try {
            result = checked.handler(action, { index: i, engine, run });
          } catch (err) {
            result = {
              error: err && err.message ? err.message : String(err),
              exception: err
            };
          }
          if (!result || typeof result !== 'object') result = {};
          results.push(result);

          if (result.error) {
            errors.push({
              index: i,
              line: actionLabel(action),
              error: result.error,
              action
            });
            if (atomic) {
              rolledBack = rollback(i);
              break;
            }
          } else if (result.message) {
            added.push(result.message);
          }
        }

        if (rolledBack) added.length = 0;

        return {
          version: VERSION,
          validated: true,
          preflight: false,
          added,
          errors,
          results,
          rolledBack,
          executed: results.length,
          total: list.length,
          atomic,
          before
        };
      }
    };

    return engine;
  }

  return { VERSION, create, ActionExecutionError };
});
