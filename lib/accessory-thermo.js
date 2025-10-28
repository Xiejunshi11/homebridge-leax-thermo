const {
  buildCtrlFrame, buildQueryFrame, cToProtoPair, protoPairToC, hexByte
} = require('./leax-protocol');

const PT_AC  = 0x0C;
const PT_FH  = 0x0D;

class LeaxThermoAccessory {
  constructor(platform, accessory) {
    this.platform = platform;
    this.log = platform.log;
    this.api = platform.api;
    this.hap = this.api.hap;
    this.accessory = accessory;
    this.context = accessory.context || {};

    this.serviceThermo = this.accessory.getService(this.hap.Service.Thermostat)
      || this.accessory.addService(this.hap.Service.Thermostat, accessory.displayName);

    this.serviceFan = null;
    this.serviceFloor = null;

    this.serviceThermo.getCharacteristic(this.hap.Characteristic.TemperatureDisplayUnits)
      .onGet(() => this.hap.Characteristic.TemperatureDisplayUnits.CELSIUS);

    this.serviceThermo.getCharacteristic(this.hap.Characteristic.TargetTemperature)
      .setProps({ minValue: 5, maxValue: 35, minStep: 0.5 })
      .onGet(() => this.currentTargetC || 26)
      .onSet(v => this.setTargetTemperature(v));

    this.serviceThermo.getCharacteristic(this.hap.Characteristic.CurrentTemperature)
      .onGet(() => this.currentC || this.currentTargetC || 25);

    this.serviceThermo.getCharacteristic(this.hap.Characteristic.TargetHeatingCoolingState)
      .setProps({ minValue: 0, maxValue: 3 })
      .onGet(() => this.hkTargetHC || 0)
      .onSet(v => this.setMode(v));

    this.serviceThermo.getCharacteristic(this.hap.Characteristic.CurrentHeatingCoolingState)
      .onGet(() => this.hkCurrentHC || 0);
  }

  bindPanel(def, link, hap, api) {
    this.def = def;
    this.link = link;
    const info = this.accessory.getService(hap.Service.AccessoryInformation);
    info.setCharacteristic(hap.Characteristic.Manufacturer, 'LEAX')
        .setCharacteristic(hap.Characteristic.Model, `Panel ${def.panelType}`)
        .setCharacteristic(hap.Characteristic.SerialNumber, def.panelIdHex);

    if (def.exposeFan) {
      this.serviceFan = this.accessory.getService(hap.Service.Fanv2)
        || this.accessory.addService(hap.Service.Fanv2, `${this.accessory.displayName} 风速`);
      this.serviceFan.getCharacteristic(hap.Characteristic.Active)
        .onGet(() => (this.fanActive ? 1 : 0))
        .onSet(v => this.setFanActive(v === 1));
      this.serviceFan.getCharacteristic(this.hap.Characteristic.RotationSpeed)
        .setProps({ minValue: 0, maxValue: 3, minStep: 1 })
        .onGet(() => this.fanSpeed ?? 0)
        .onSet(v => this.setFanSpeed(Math.round(v)));
    }

    if (def.hasFloorHeat) {
      this.serviceFloor = this.accessory.getService(hap.Service.Switch)
        || this.accessory.addService(hap.Service.Switch, `${this.accessory.displayName} 地暖`);
      this.serviceFloor.getCharacteristic(this.hap.Characteristic.On)
        .onGet(() => !!this.floorOn)
        .onSet(v => this.setFloor(v));
    }

    this.link.setPanelQuery(() => buildQueryFrame(this.def.panelIdHex));
  }

  onFrame(frame) {
    const fc = frame[1];
    const len = (frame[2] << 8) | frame[3];
    const data = frame.slice(4, 4 + len);
    if (fc === 0x07) this._parseQueryReply(data);
    if (fc === 0x05) this._parseReport(data);
    if (fc === 0x06) this._parseAck(data);
  }

  _parseQueryReply(data) {
    const panelId = data[0];
    if (panelId !== hexByte(this.def.panelIdHex)) return;
    try {
      const slice = data.slice(4);
      if (slice.length >= 8) {
        const acOn = slice[0];
        const acMode = slice[1];
        const setT = (slice[2] << 8) | slice[3];
        const fan = slice[4];
        const roomT = (slice[5] << 8) | slice[6];
        const hum = slice[7];
        this._updateFromAC(acOn, acMode, setT, fan, roomT, hum);
      }
      if (slice.length >= 13) {
        const off = 8;
        const fhOn = slice[off + 0];
        const fhSet = (slice[off + 1] << 8) | slice[off + 2];
        const fhRoom = (slice[off + 3] << 8) | slice[off + 4];
        this._updateFromFloor(fhOn, fhSet, fhRoom);
      }
    } catch (e) {
      this.platform.log.warn('[LEAX] 宽松解析 07 失败：', e.message);
    }
  }

  _parseReport(data) {
    if (data.length < 3) return;
    const panelId = data[1];
    if (panelId !== hexByte(this.def.panelIdHex)) return;
    const fixed = data[2];
    if (fixed !== 0x05) return;

    const pointId = data[3];
    if (pointId === 0x03) {
      const c = protoPairToC(data[4], data[5]);
      this.currentTargetC = c;
      this.serviceThermo.updateCharacteristic(this.hap.Characteristic.TargetTemperature, c);
    } else if (pointId === 0x05) {
      const c = protoPairToC(data[4], data[5]);
      this.currentC = c;
      this.serviceThermo.updateCharacteristic(this.hap.Characteristic.CurrentTemperature, c);
    } else if (pointId === 0x06) {
      this.humidity = data[4];
    } else if (pointId === 0x01) {
      const on = data[4] === 1;
      this._applyHKOnOff(on);
    } else if (pointId === 0x02) {
      this._applyHKMode(data[4]);
    } else if (pointId === 0x04) {
      this._applyFan(data[4]);
    } else if (pointId === 0x07 && this.serviceFloor) {
      this.floorOn = data[4] === 1;
      this.serviceFloor.updateCharacteristic(this.hap.Characteristic.On, this.floorOn);
    }
  }

  _parseAck(data) { }

  _updateFromAC(on, mode, setT10, fan, roomT10, hum) {
    this._applyHKOnOff(on === 1);
    this._applyHKMode(mode);
    const targetC = setT10 / 10.0;
    const roomC = roomT10 / 10.0;
    this.currentTargetC = targetC;
    this.currentC = roomC;
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.TargetTemperature, targetC);
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.CurrentTemperature, roomC);
    this._applyFan(fan);
    this.humidity = hum;
  }

  _updateFromFloor(on, setT10, roomT10) {
    if (this.serviceFloor) {
      this.floorOn = on === 1;
      this.serviceFloor.updateCharacteristic(this.hap.Characteristic.On, this.floorOn);
    }
  }

  _applyHKOnOff(on) {
    this.hkTargetHC = on ? this.hkTargetHC ?? 1 : 0;
    this.hkCurrentHC = on ? (this.hkCurrentHC ?? 1) : 0;
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.TargetHeatingCoolingState, this.hkTargetHC);
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.CurrentHeatingCoolingState, this.hkCurrentHC);
  }

  _applyHKMode(mode) {
    const map = {0:3, 1:1, 2:2, 3:3};
    this.hkTargetHC = map[mode] ?? 0;
    this.hkCurrentHC = this.hkTargetHC === 0 ? 0 : (this.hkTargetHC === 1 ? 1 : 2);
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.TargetHeatingCoolingState, this.hkTargetHC);
    this.serviceThermo.updateCharacteristic(this.hap.Characteristic.CurrentHeatingCoolingState, this.hkCurrentHC);
  }

  _applyFan(fan) {
    if (this.serviceFan) {
      this.fanSpeed = fan;
      this.fanActive = 1;
      this.serviceFan.updateCharacteristic(this.hap.Characteristic.RotationSpeed, fan);
      this.serviceFan.updateCharacteristic(this.hap.Characteristic.Active, this.fanActive);
    }
  }

  setTargetTemperature(v) {
    this.currentTargetC = v;
    const bytes = cToProtoPair(v);
    const buf = buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x03, bytes);
    this.link.write(buf);
  }

  setMode(hkMode) {
    if (hkMode === 0) {
      const buf = buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x01, [0x00]);
      this.link.write(buf);
      this._applyHKOnOff(false);
      return;
    }
    const map = {1:1, 2:2, 3:0};
    const m = map[hkMode] ?? 0;
    this.link.write(buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x01, [0x01]));
    this.link.write(buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x02, [m]));
    this._applyHKOnOff(true);
    this._applyHKMode(m);
  }

  setFanActive(on) {
    if (on) {
      this.link.write(buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x01, [0x01]));
    }
  }

  setFanSpeed(v) {
    const clamped = Math.max(0, Math.min(3, v|0));
    this.link.write(buildCtrlFrame(this.def.panelType, this.def.panelIdHex, PT_AC, 0x04, [clamped]));
  }

  setFloor(on) {
    this.floorOn = !!on;
    const buf = buildCtrlFrame(this.def.panelType, this.def.panelIdHex, 0x0D, 0x01, [on ? 0x01 : 0x00]);
    this.link.write(buf);
  }
}

module.exports = { LeaxThermoAccessory };
