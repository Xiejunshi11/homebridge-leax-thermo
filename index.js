const { LeaxTcp } = require('./lib/leax-tcp');
const { LeaxThermoAccessory } = require('./lib/accessory-thermo');

let hap;

module.exports = (api) => {
  hap = api.hap;
  api.registerPlatform('LeaxThermoPlatform', LeaxThermoPlatform);
};

class LeaxThermoPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.accessories = new Map();

    this.tcp = new LeaxTcp(
      this.log,
      this.config.host,
      this.config.port || 23,
      this.config.pollIntervalMs || 3000
    );

    this.api.on('didFinishLaunching', () => {
      const panels = this.config.panels || [];
      panels.forEach(pd => this.registerPanel(pd));
      this.tcp.onRx((frame) => {
        for (const acc of this.accessories.values()) acc.onFrame(frame);
      });
      this.tcp.start();
    });
  }

  configureAccessory(accessory) {
    this.accessories.set(accessory.UUID, new LeaxThermoAccessory(this, accessory));
  }

  registerPanel(panelDef) {
    const uuid = this.api.hap.uuid.generate(`leax-thermo:${panelDef.panelIdHex}`);
    let wrapper = this.accessories.get(uuid);
    if (!wrapper) {
      const accessory = new this.api.platformAccessory(panelDef.name, uuid);
      wrapper = new LeaxThermoAccessory(this, accessory);
      this.api.registerPlatformAccessories('homebridge-leax-thermo', 'LeaxThermoPlatform', [accessory]);
      this.accessories.set(uuid, wrapper);
    }
    wrapper.bindPanel(panelDef, this.tcp, hap, this.api);
  }
}
