// Chrome 61 / Android System WebView 61 / iOS WKWebView Runtime Polyfills for SoulCode v2.0.
// Injected at top of app.js, player.js, and worker.js. Zero external URLs, zero globalThis literals.
(function installSoulCodePolyfills(root) {
  'use strict';
  if (!root) return;

  if (typeof Object.hasOwn !== 'function') {
    Object.defineProperty(Object, 'hasOwn', {
      configurable: true,
      writable: true,
      value: function hasOwn(obj, prop) {
        if (obj === null || obj === undefined) {
          throw new TypeError('Cannot convert undefined or null to object');
        }
        return Object.prototype.hasOwnProperty.call(Object(obj), prop);
      },
    });
  }

  if (typeof Object.fromEntries !== 'function') {
    Object.defineProperty(Object, 'fromEntries', {
      configurable: true,
      writable: true,
      value: function fromEntries(iterable) {
        var out = {};
        if (!iterable) return out;
        if (Array.isArray(iterable)) {
          for (var i = 0; i < iterable.length; i++) {
            var pair = iterable[i];
            if (pair && pair.length >= 1) out[pair[0]] = pair[1];
          }
          return out;
        }
        if (typeof Symbol !== 'undefined' && Symbol.iterator && typeof iterable[Symbol.iterator] === 'function') {
          var it = iterable[Symbol.iterator]();
          var step = it.next();
          while (!step.done) {
            var entry = step.value;
            if (entry) out[entry[0]] = entry[1];
            step = it.next();
          }
        }
        return out;
      },
    });
  }

  if (typeof Array.prototype.flat !== 'function') {
    Object.defineProperty(Array.prototype, 'flat', {
      configurable: true,
      writable: true,
      value: function flat(depth) {
        var d = depth === undefined ? 1 : Number(depth) || 0;
        var out = [];
        (function flatten(arr, level) {
          for (var i = 0; i < arr.length; i++) {
            if (!(i in arr)) continue;
            var item = arr[i];
            if (Array.isArray(item) && level > 0) {
              flatten(item, level - 1);
            } else {
              out.push(item);
            }
          }
        })(this, d);
        return out;
      },
    });
  }

  if (typeof Array.prototype.flatMap !== 'function') {
    Object.defineProperty(Array.prototype, 'flatMap', {
      configurable: true,
      writable: true,
      value: function flatMap(callback, thisArg) {
        var mapped = [];
        for (var i = 0; i < this.length; i++) {
          if (!(i in this)) continue;
          var res = callback.call(thisArg, this[i], i, this);
          if (Array.isArray(res)) {
            for (var j = 0; j < res.length; j++) mapped.push(res[j]);
          } else {
            mapped.push(res);
          }
        }
        return mapped;
      },
    });
  }

  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function at(n) {
        var idx = Math.trunc(n) || 0;
        if (idx < 0) idx += this.length;
        if (idx < 0 || idx >= this.length) return undefined;
        return this[idx];
      },
    });
  }

  if (typeof String.prototype.at !== 'function') {
    Object.defineProperty(String.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function at(n) {
        var idx = Math.trunc(n) || 0;
        if (idx < 0) idx += this.length;
        if (idx < 0 || idx >= this.length) return undefined;
        return this.charAt(idx);
      },
    });
  }

  if (typeof Promise !== 'undefined' && typeof Promise.prototype.finally !== 'function') {
    Object.defineProperty(Promise.prototype, 'finally', {
      configurable: true,
      writable: true,
      value: function finallyPolyfill(onFinally) {
        var P = this.constructor || Promise;
        if (typeof onFinally !== 'function') return this.then(onFinally, onFinally);
        return this.then(
          function (value) {
            return P.resolve(onFinally()).then(function () { return value; });
          },
          function (reason) {
            return P.resolve(onFinally()).then(function () { throw reason; });
          }
        );
      },
    });
  }

  if (typeof root.AbortController !== 'function') {
    root.AbortController = function AbortController() {
      var listeners = [];
      this.signal = {
        aborted: false,
        addEventListener: function (type, cb) {
          if (type === 'abort' && typeof cb === 'function') listeners.push(cb);
        },
        removeEventListener: function (type, cb) {
          if (type !== 'abort') return;
          listeners = listeners.filter(function (fn) { return fn !== cb; });
        },
      };
      this.abort = function () {
        if (this.signal.aborted) return;
        this.signal.aborted = true;
        for (var i = 0; i < listeners.length; i++) {
          try { listeners[i]({ type: 'abort' }); } catch (e) {}
        }
      };
    };
  }

  // Chrome 61 ResizeObserver fallback (native ResizeObserver landed in Chrome 64)
  if (typeof root.ResizeObserver !== 'function') {
    root.ResizeObserver = function ResizeObserver(callback) {
      var targets = [];
      var scheduled = false;
      var selfObserver = this;

      function measureTarget(el) {
        var w = el && (el.clientWidth || el.offsetWidth || 0);
        var h = el && (el.clientHeight || el.offsetHeight || 0);
        return {
          target: el,
          contentRect: { x: 0, y: 0, width: w, height: h, top: 0, left: 0, bottom: h, right: w },
        };
      }

      function notify() {
        scheduled = false;
        if (!targets.length || typeof callback !== 'function') return;
        var entries = [];
        for (var i = 0; i < targets.length; i++) {
          entries.push(measureTarget(targets[i]));
        }
        try {
          callback(entries, selfObserver);
        } catch (e) {}
      }

      function scheduleNotify() {
        if (scheduled || !targets.length) return;
        scheduled = true;
        setTimeout(notify, 16);
      }

      if (typeof root.addEventListener === 'function') {
        root.addEventListener('resize', scheduleNotify);
        root.addEventListener('orientationchange', scheduleNotify);
      }

      this.observe = function (el) {
        if (!el || targets.indexOf(el) !== -1) return;
        targets.push(el);
        scheduleNotify();
      };
      this.unobserve = function (el) {
        var idx = targets.indexOf(el);
        if (idx !== -1) targets.splice(idx, 1);
      };
      this.disconnect = function () {
        targets.length = 0;
        if (typeof root.removeEventListener === 'function') {
          root.removeEventListener('resize', scheduleNotify);
          root.removeEventListener('orientationchange', scheduleNotify);
        }
      };
    };
  }

  if (typeof document !== 'undefined') {
    var applyReplaceChildren = function (Proto) {
      if (!Proto || typeof Proto.replaceChildren === 'function') return;
      Object.defineProperty(Proto, 'replaceChildren', {
        configurable: true,
        writable: true,
        value: function replaceChildren() {
          while (this.firstChild) this.removeChild(this.firstChild);
          for (var i = 0; i < arguments.length; i++) {
            var node = arguments[i];
            if (typeof node === 'string') {
              this.appendChild(document.createTextNode(node));
            } else if (node) {
              this.appendChild(node);
            }
          }
        },
      });
    };
    if (typeof Element !== 'undefined') applyReplaceChildren(Element.prototype);
    if (typeof DocumentFragment !== 'undefined') applyReplaceChildren(DocumentFragment.prototype);

    var polyfillDialogElement = function (dlg) {
      if (!dlg || typeof dlg.showModal === 'function') return;
      Object.defineProperty(dlg, 'open', {
        configurable: true,
        get: function () { return dlg.hasAttribute('open'); },
        set: function (v) {
          if (v) dlg.setAttribute('open', '');
          else dlg.removeAttribute('open');
        },
      });
      dlg.showModal = function () {
        dlg.setAttribute('open', '');
        dlg.classList.add('xhs-dialog-fallback-open');
        document.documentElement.classList.add('xhs-has-modal');
      };
      dlg.close = function (ret) {
        dlg.removeAttribute('open');
        dlg.classList.remove('xhs-dialog-fallback-open');
        if (!document.querySelector('dialog[open]')) {
          document.documentElement.classList.remove('xhs-has-modal');
        }
        if (typeof ret === 'string') dlg.returnValue = ret;
        try { dlg.dispatchEvent(new Event('close')); } catch (e) {}
      };
    };

    var initDomChecks = function () {
      var dialogs = document.querySelectorAll('dialog');
      for (var i = 0; i < dialogs.length; i++) polyfillDialogElement(dialogs[i]);

      try {
        var flex = document.createElement('div');
        flex.style.display = 'flex';
        flex.style.flexDirection = 'column';
        flex.style.rowGap = '1px';
        flex.style.position = 'absolute';
        flex.style.visibility = 'hidden';
        flex.appendChild(document.createElement('div'));
        flex.appendChild(document.createElement('div'));
        if (document.body) {
          document.body.appendChild(flex);
          var supported = flex.scrollHeight === 1;
          document.body.removeChild(flex);
          if (!supported) {
            document.documentElement.classList.add('no-flex-gap');
          }
        }
      } catch (e) {}
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDomChecks);
    } else {
      initDomChecks();
    }
  }
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : {});
