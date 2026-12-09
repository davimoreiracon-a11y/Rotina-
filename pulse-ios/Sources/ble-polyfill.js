// Pulse AI (app iPhone): navigator.bluetooth implementado sobre o CoreBluetooth do app.
// Só o necessário para a leitura da H59 (src/devices/h59/webBluetooth.ts):
// requestDevice, conectar, serviços, características, ler, escrever e notificações.
(() => {
  if (navigator.bluetooth || !window.webkit || !window.webkit.messageHandlers.pulseBle) return;
  const pending = new Map();
  const chars = new Map();
  const devices = new Map();
  let seq = 0;

  const toB64 = (src) => {
    const u8 = src instanceof Uint8Array ? src : ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  };
  const fromB64 = (b64) => {
    const s = atob(b64 || '');
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8.buffer;
  };
  const norm = (u) => (typeof u === 'number' ? u.toString(16).padStart(4, '0') : String(u).toLowerCase());
  const call = (op, args) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      window.webkit.messageHandlers.pulseBle.postMessage(Object.assign({ id, op }, args || {}));
    });

  window.__pulseBle = {
    resolve(id, value) {
      const p = pending.get(id);
      if (p) { pending.delete(id); p.resolve(value); }
    },
    reject(id, name, message) {
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      const e = new Error(message);
      e.name = name;
      p.reject(e);
    },
    notify(key, b64) {
      const c = chars.get(key);
      if (!c) return;
      c.value = new DataView(fromB64(b64));
      c.dispatchEvent(new Event('characteristicvaluechanged'));
    },
    disconnected(deviceId) {
      const d = devices.get(deviceId);
      if (!d) return;
      d.gatt.connected = false;
      d.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };

  class Characteristic extends EventTarget {
    constructor(device, service, uuid) {
      super();
      this.uuid = uuid;
      this.value = null;
      this._a = { device, service, characteristic: uuid };
      this._key = device + '|' + service + '|' + uuid;
      chars.set(this._key, this);
    }
    async readValue() {
      this.value = new DataView(fromB64(await call('read', this._a)));
      return this.value;
    }
    async writeValue(d) {
      await call('write', Object.assign({ data: toB64(d), withResponse: true }, this._a));
    }
    async writeValueWithResponse(d) {
      await this.writeValue(d);
    }
    async writeValueWithoutResponse(d) {
      await call('write', Object.assign({ data: toB64(d), withResponse: false }, this._a));
    }
    async startNotifications() {
      await call('notify', Object.assign({ key: this._key }, this._a));
      return this;
    }
  }

  class Service {
    constructor(device, uuid) {
      this.device = device;
      this.uuid = uuid;
    }
    async getCharacteristic(u) {
      const uuid = norm(u);
      await call('getCharacteristic', { device: this.device, service: this.uuid, characteristic: uuid });
      return new Characteristic(this.device, this.uuid, uuid);
    }
  }

  class Device extends EventTarget {
    constructor(id, name) {
      super();
      this.id = id;
      this.name = name;
      const dev = this;
      this.gatt = {
        device: dev,
        connected: false,
        async connect() {
          await call('connect', { device: id });
          this.connected = true;
          return this;
        },
        disconnect() {
          this.connected = false;
          window.webkit.messageHandlers.pulseBle.postMessage({ id: ++seq, op: 'disconnect', device: id });
        },
        async getPrimaryService(u) {
          const uuid = norm(u);
          await call('getService', { device: id, service: uuid });
          return new Service(id, uuid);
        },
      };
    }
  }

  const bluetooth = {
    __native: true,
    getAvailability: () => call('availability'),
    async requestDevice(opts) {
      const o = opts || {};
      const prefixes = (o.filters || []).map((f) => f.namePrefix).filter(Boolean);
      const r = await call('requestDevice', { namePrefixes: prefixes, acceptAll: !!o.acceptAllDevices });
      const d = new Device(r.id, r.name);
      devices.set(r.id, d);
      return d;
    },
  };
  Object.defineProperty(navigator, 'bluetooth', { value: bluetooth, configurable: true });
})();
