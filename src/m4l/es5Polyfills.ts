type AnyRecord = Record<string, unknown>;

interface IteratorStep<T> {
  value: T | undefined;
  done: boolean;
}

interface ArrayBackedIterator<T> extends Array<T> {
  next(): IteratorStep<T>;
}

interface PolyfillMapLike<K = unknown, V = unknown> {
  _keys: K[];
  _vals: V[];
  size: number;
  get(key: K): V | undefined;
  set(key: K, value: V): PolyfillMapLike<K, V>;
  has(key: K): boolean;
  delete(key: K): boolean;
  clear(): void;
  forEach(callback: (value: V, key: K, map: PolyfillMapLike<K, V>) => void, thisArg?: unknown): void;
  keys(): ArrayBackedIterator<K>;
  values(): ArrayBackedIterator<V>;
  entries(): ArrayBackedIterator<[K, V]>;
}

interface PolyfillSetLike<T = unknown> {
  _keys: T[];
  _vals: T[];
  size: number;
  add(value: T): PolyfillSetLike<T>;
  has(value: T): boolean;
  delete(value: T): boolean;
  clear(): void;
  forEach(callback: (value: T, key: T, set: PolyfillSetLike<T>) => void, thisArg?: unknown): void;
  keys(): ArrayBackedIterator<T>;
  values(): ArrayBackedIterator<T>;
  entries(): ArrayBackedIterator<[T, T]>;
}

function getGlobalScope(): AnyRecord {
  if (typeof globalThis !== 'undefined') {
    return globalThis as unknown as AnyRecord;
  }
  // eslint-disable-next-line no-new-func
  return Function('return this')() as AnyRecord;
}

function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (typeof a === 'number' && typeof b === 'number' && isNaN(a) && isNaN(b));
}

function normalizeZero<T>(value: T): T {
  return value === 0 ? (0 as unknown as T) : value;
}

function defineNonEnumerable(target: AnyRecord, key: string, value: unknown): void {
  if (typeof Object.defineProperty === 'function') {
    try {
      Object.defineProperty(target, key, {
        value,
        writable: true,
        configurable: true,
        enumerable: false,
      });
      return;
    } catch (_err) {
      // Fallback for restricted host objects
    }
  }
  target[key] = value;
}

function createArrayBackedIterator<T>(items: T[]): ArrayBackedIterator<T> {
  const arr = items.slice() as ArrayBackedIterator<T>;
  let index = 0;
  defineNonEnumerable(arr as unknown as AnyRecord, 'next', function next(): IteratorStep<T> {
    if (index < arr.length) {
      const value = arr[index];
      index += 1;
      return { value, done: false };
    }
    return { value: undefined, done: true };
  });
  return arr;
}

function isMapLike(candidate: unknown): candidate is {
  forEach: (cb: (value: unknown, key: unknown) => void) => void;
} {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const rec = candidate as AnyRecord;
  return (
    typeof rec.forEach === 'function' &&
    typeof rec.get === 'function' &&
    typeof rec.set === 'function' &&
    typeof rec.has === 'function'
  );
}

function isSetOrForEachIterable(candidate: unknown): candidate is {
  forEach: (cb: (value: unknown) => void) => void;
} {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return false;
  }
  const rec = candidate as AnyRecord;
  return typeof rec.forEach === 'function' && typeof rec.length !== 'number';
}

function toArrayFromSource(items: unknown): unknown[] {
  if (items === null || items === undefined) {
    throw new TypeError('Array.from requires an array-like or iterable object.');
  }

  if (typeof items === 'string') {
    const chars: string[] = [];
    for (let i = 0; i < items.length; i++) {
      chars.push(items.charAt(i));
    }
    return chars;
  }

  const obj = Object(items) as AnyRecord;

  if (typeof Symbol === 'function' && Symbol.iterator) {
    const iterFn = obj[Symbol.iterator as unknown as string];
    if (typeof iterFn === 'function') {
      const iterator = (iterFn as () => { next: () => IteratorStep<unknown> }).call(obj);
      const out: unknown[] = [];
      let step = iterator.next();
      while (!step.done) {
        out.push(step.value);
        step = iterator.next();
      }
      return out;
    }
  }

  if (isMapLike(obj)) {
    const entries: Array<[unknown, unknown]> = [];
    obj.forEach(function collectEntry(value: unknown, key: unknown): void {
      entries.push([key, value]);
    });
    return entries;
  }

  if (isSetOrForEachIterable(obj)) {
    const values: unknown[] = [];
    obj.forEach(function collectValue(value: unknown): void {
      values.push(value);
    });
    return values;
  }

  if (typeof obj.next === 'function') {
    const out: unknown[] = [];
    const nextFn = obj.next as () => IteratorStep<unknown>;
    let step = nextFn.call(obj);
    while (!step.done) {
      out.push(step.value);
      step = nextFn.call(obj);
    }
    return out;
  }

  const len = Number(obj.length) >>> 0;
  const result: unknown[] = [];
  for (let i = 0; i < len; i++) {
    result.push(obj[String(i)]);
  }
  return result;
}

/**
 * Installs idempotent ES5 polyfills onto `targetGlobal` (or the current global object)
 * for Max `js`/`jsui` SpiderMonkey ES5 compatibility.
 */
export function installEs5Polyfills(targetGlobal?: AnyRecord): void {
  const g = targetGlobal || getGlobalScope();

  const ObjectCtor = (g.Object as AnyRecord | undefined) || Object;
  const ArrayCtor = (g.Array as AnyRecord | undefined) || Array;
  const StringCtor = (g.String as AnyRecord | undefined) || String;
  const NumberCtor = (g.Number as AnyRecord | undefined) || Number;

  if (typeof ObjectCtor.assign !== 'function') {
    ObjectCtor.assign = function assign(target: unknown): AnyRecord {
      if (target === null || target === undefined) {
        throw new TypeError('Cannot convert undefined or null to object');
      }
      const to = Object(target) as AnyRecord;
      for (let i = 1; i < arguments.length; i++) {
        const nextSource = arguments[i] as AnyRecord | null | undefined;
        if (nextSource !== null && nextSource !== undefined) {
          for (const nextKey in nextSource) {
            if (Object.prototype.hasOwnProperty.call(nextSource, nextKey)) {
              to[nextKey] = nextSource[nextKey];
            }
          }
        }
      }
      return to;
    };
  }

  if (typeof ArrayCtor.from !== 'function') {
    ArrayCtor.from = function from(
      items: unknown,
      mapFn?: (value: unknown, index: number) => unknown,
      thisArg?: unknown
    ): unknown[] {
      if (mapFn !== undefined && typeof mapFn !== 'function') {
        throw new TypeError('Array.from: when provided, the second argument must be a function');
      }
      const raw = toArrayFromSource(items);
      if (!mapFn) {
        return raw;
      }
      const mapped: unknown[] = [];
      for (let i = 0; i < raw.length; i++) {
        mapped.push(mapFn.call(thisArg, raw[i], i));
      }
      return mapped;
    };
  }

  const arrayProto = (ArrayCtor.prototype as AnyRecord | undefined) || (Array.prototype as unknown as AnyRecord);

  if (typeof arrayProto.find !== 'function') {
    defineNonEnumerable(
      arrayProto,
      'find',
      function find(
        this: unknown[],
        predicate: (value: unknown, index: number, list: unknown[]) => boolean,
        thisArg?: unknown
      ): unknown {
        if (this === null || this === undefined) {
          throw new TypeError('Array.prototype.find called on null or undefined');
        }
        if (typeof predicate !== 'function') {
          throw new TypeError('predicate must be a function');
        }
        const list = Object(this) as unknown[];
        const length = list.length >>> 0;
        for (let i = 0; i < length; i++) {
          const value = list[i];
          if (predicate.call(thisArg, value, i, list)) {
            return value;
          }
        }
        return undefined;
      }
    );
  }

  if (typeof arrayProto.findIndex !== 'function') {
    defineNonEnumerable(
      arrayProto,
      'findIndex',
      function findIndex(
        this: unknown[],
        predicate: (value: unknown, index: number, list: unknown[]) => boolean,
        thisArg?: unknown
      ): number {
        if (this === null || this === undefined) {
          throw new TypeError('Array.prototype.findIndex called on null or undefined');
        }
        if (typeof predicate !== 'function') {
          throw new TypeError('predicate must be a function');
        }
        const list = Object(this) as unknown[];
        const length = list.length >>> 0;
        for (let i = 0; i < length; i++) {
          if (predicate.call(thisArg, list[i], i, list)) {
            return i;
          }
        }
        return -1;
      }
    );
  }

  if (typeof arrayProto.includes !== 'function') {
    defineNonEnumerable(
      arrayProto,
      'includes',
      function includes(this: unknown[], searchElement: unknown, fromIndex?: number): boolean {
        if (this === null || this === undefined) {
          throw new TypeError('Array.prototype.includes called on null or undefined');
        }
        const list = Object(this) as unknown[];
        const len = list.length >>> 0;
        if (len === 0) {
          return false;
        }
        const n = typeof fromIndex === 'number' && isFinite(fromIndex) ? Math.floor(fromIndex) : 0;
        let k = n >= 0 ? n : len + n;
        if (k < 0) {
          k = 0;
        }
        while (k < len) {
          if (sameValueZero(list[k], searchElement)) {
            return true;
          }
          k += 1;
        }
        return false;
      }
    );
  }

  const stringProto =
    (StringCtor.prototype as AnyRecord | undefined) || (String.prototype as unknown as AnyRecord);

  if (typeof stringProto.startsWith !== 'function') {
    defineNonEnumerable(
      stringProto,
      'startsWith',
      function startsWith(this: string, searchString: string, position?: number): boolean {
        if (this === null || this === undefined) {
          throw new TypeError('String.prototype.startsWith called on null or undefined');
        }
        const str = String(this);
        const search = String(searchString);
        const pos =
          typeof position === 'number' && isFinite(position) && position > 0
            ? Math.floor(position)
            : 0;
        return str.slice(pos, pos + search.length) === search;
      }
    );
  }

  if (typeof NumberCtor.isFinite !== 'function') {
    NumberCtor.isFinite = function isFinitePolyfill(value: unknown): boolean {
      return typeof value === 'number' && isFinite(value);
    };
  }

  if (typeof NumberCtor.isInteger !== 'function') {
    NumberCtor.isInteger = function isIntegerPolyfill(value: unknown): boolean {
      return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
    };
  }

  const arrayFromFn = ArrayCtor.from as (items: unknown) => unknown[];

  if (typeof g.Map !== 'function') {
    g.Map = createPolyfillMapConstructor(arrayFromFn);
  }

  if (typeof g.Set !== 'function') {
    g.Set = createPolyfillSetConstructor(arrayFromFn);
  }
}

function createPolyfillMapConstructor(
  arrayFromFn: (items: unknown) => unknown[]
): new (entries?: unknown) => PolyfillMapLike {
  const PolyfillMap = function PolyfillMap(
    this: PolyfillMapLike,
    entries?: unknown
  ): void {
    this._keys = [];
    this._vals = [];
    this.size = 0;
    if (entries !== null && entries !== undefined) {
      const items = arrayFromFn(entries);
      for (let i = 0; i < items.length; i++) {
        const pair = items[i] as [unknown, unknown] | undefined;
        if (pair && typeof pair === 'object') {
          this.set(pair[0], pair[1]);
        }
      }
    }
  };

  PolyfillMap.prototype._indexOfKey = function _indexOfKey(
    this: PolyfillMapLike,
    key: unknown
  ): number {
    for (let i = 0; i < this._keys.length; i++) {
      if (sameValueZero(this._keys[i], key)) {
        return i;
      }
    }
    return -1;
  };

  PolyfillMap.prototype.get = function get(
    this: PolyfillMapLike & { _indexOfKey: (k: unknown) => number },
    key: unknown
  ): unknown {
    const idx = this._indexOfKey(key);
    return idx >= 0 ? this._vals[idx] : undefined;
  };

  PolyfillMap.prototype.set = function set(
    this: PolyfillMapLike & { _indexOfKey: (k: unknown) => number },
    key: unknown,
    value: unknown
  ): PolyfillMapLike {
    const canonicalKey = normalizeZero(key);
    const idx = this._indexOfKey(canonicalKey);
    if (idx >= 0) {
      this._vals[idx] = value;
    } else {
      this._keys.push(canonicalKey);
      this._vals.push(value);
      this.size = this._keys.length;
    }
    return this;
  };

  PolyfillMap.prototype.has = function has(
    this: PolyfillMapLike & { _indexOfKey: (k: unknown) => number },
    key: unknown
  ): boolean {
    return this._indexOfKey(key) >= 0;
  };

  PolyfillMap.prototype.delete = function deleteKey(
    this: PolyfillMapLike & { _indexOfKey: (k: unknown) => number },
    key: unknown
  ): boolean {
    const idx = this._indexOfKey(key);
    if (idx < 0) {
      return false;
    }
    this._keys.splice(idx, 1);
    this._vals.splice(idx, 1);
    this.size = this._keys.length;
    return true;
  };

  PolyfillMap.prototype.clear = function clear(this: PolyfillMapLike): void {
    this._keys = [];
    this._vals = [];
    this.size = 0;
  };

  PolyfillMap.prototype.forEach = function forEach(
    this: PolyfillMapLike,
    callback: (value: unknown, key: unknown, map: PolyfillMapLike) => void,
    thisArg?: unknown
  ): void {
    const keysSnap = this._keys.slice();
    const valsSnap = this._vals.slice();
    for (let i = 0; i < keysSnap.length; i++) {
      if (this.has(keysSnap[i])) {
        callback.call(thisArg, valsSnap[i], keysSnap[i], this);
      }
    }
  };

  PolyfillMap.prototype.keys = function keys(this: PolyfillMapLike): ArrayBackedIterator<unknown> {
    return createArrayBackedIterator(this._keys);
  };

  PolyfillMap.prototype.values = function values(
    this: PolyfillMapLike
  ): ArrayBackedIterator<unknown> {
    return createArrayBackedIterator(this._vals);
  };

  PolyfillMap.prototype.entries = function entries(
    this: PolyfillMapLike
  ): ArrayBackedIterator<[unknown, unknown]> {
    const pairs: Array<[unknown, unknown]> = [];
    for (let i = 0; i < this._keys.length; i++) {
      pairs.push([this._keys[i], this._vals[i]]);
    }
    return createArrayBackedIterator(pairs);
  };

  return PolyfillMap as unknown as new (entries?: unknown) => PolyfillMapLike;
}

function createPolyfillSetConstructor(
  arrayFromFn: (items: unknown) => unknown[]
): new (items?: unknown) => PolyfillSetLike {
  const PolyfillSet = function PolyfillSet(this: PolyfillSetLike, items?: unknown): void {
    this._keys = [];
    this._vals = this._keys;
    this.size = 0;
    if (items !== null && items !== undefined) {
      const list = arrayFromFn(items);
      for (let i = 0; i < list.length; i++) {
        this.add(list[i]);
      }
    }
  };

  PolyfillSet.prototype._indexOfValue = function _indexOfValue(
    this: PolyfillSetLike,
    value: unknown
  ): number {
    for (let i = 0; i < this._keys.length; i++) {
      if (sameValueZero(this._keys[i], value)) {
        return i;
      }
    }
    return -1;
  };

  PolyfillSet.prototype.add = function add(
    this: PolyfillSetLike & { _indexOfValue: (v: unknown) => number },
    value: unknown
  ): PolyfillSetLike {
    const canonicalValue = normalizeZero(value);
    if (this._indexOfValue(canonicalValue) < 0) {
      this._keys.push(canonicalValue);
      this.size = this._keys.length;
    }
    return this;
  };

  PolyfillSet.prototype.has = function has(
    this: PolyfillSetLike & { _indexOfValue: (v: unknown) => number },
    value: unknown
  ): boolean {
    return this._indexOfValue(value) >= 0;
  };

  PolyfillSet.prototype.delete = function deleteValue(
    this: PolyfillSetLike & { _indexOfValue: (v: unknown) => number },
    value: unknown
  ): boolean {
    const idx = this._indexOfValue(value);
    if (idx < 0) {
      return false;
    }
    this._keys.splice(idx, 1);
    this.size = this._keys.length;
    return true;
  };

  PolyfillSet.prototype.clear = function clear(this: PolyfillSetLike): void {
    this._keys = [];
    this._vals = this._keys;
    this.size = 0;
  };

  PolyfillSet.prototype.forEach = function forEach(
    this: PolyfillSetLike,
    callback: (value: unknown, key: unknown, set: PolyfillSetLike) => void,
    thisArg?: unknown
  ): void {
    const snap = this._keys.slice();
    for (let i = 0; i < snap.length; i++) {
      if (this.has(snap[i])) {
        callback.call(thisArg, snap[i], snap[i], this);
      }
    }
  };

  PolyfillSet.prototype.keys = function keys(this: PolyfillSetLike): ArrayBackedIterator<unknown> {
    return createArrayBackedIterator(this._keys);
  };

  PolyfillSet.prototype.values = function values(
    this: PolyfillSetLike
  ): ArrayBackedIterator<unknown> {
    return createArrayBackedIterator(this._keys);
  };

  PolyfillSet.prototype.entries = function entries(
    this: PolyfillSetLike
  ): ArrayBackedIterator<[unknown, unknown]> {
    const pairs: Array<[unknown, unknown]> = [];
    for (let i = 0; i < this._keys.length; i++) {
      pairs.push([this._keys[i], this._keys[i]]);
    }
    return createArrayBackedIterator(pairs);
  };

  return PolyfillSet as unknown as new (items?: unknown) => PolyfillSetLike;
}

installEs5Polyfills();
