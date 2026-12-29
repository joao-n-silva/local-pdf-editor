(function installPdfEditorCompatibility(global) {
  for (const Collection of [Map, WeakMap]) {
    if (!Collection.prototype.getOrInsert) {
      Collection.prototype.getOrInsert = function (key, value) {
        if (this.has(key)) return this.get(key);
        this.set(key, value);
        return value;
      };
    }
    if (!Collection.prototype.getOrInsertComputed) {
      Collection.prototype.getOrInsertComputed = function (key, callback) {
        if (this.has(key)) return this.get(key);
        const value = callback(key);
        this.set(key, value);
        return value;
      };
    }
  }
  if (!Promise.try) {
    Promise.try = function (callback, ...args) {
      return new Promise(resolve => resolve(callback(...args)));
    };
  }
  if (!Math.sumPrecise) {
    Math.sumPrecise = function (values) {
      let sum = 0;
      let correction = 0;
      for (const value of values) {
        const adjusted = value - correction;
        const next = sum + adjusted;
        correction = next - sum - adjusted;
        sum = next;
      }
      return sum;
    };
  }
})(globalThis);
