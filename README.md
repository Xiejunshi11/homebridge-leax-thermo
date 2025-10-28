# LEAX Thermostat （LEAX 温控）for Homebridge

**TCP 串口服务器 → RS485 → LEAX 温控面板** 的 Homebridge 平台插件。  
支持 6208U / 1008U / 1008UM；映射 Thermostat + 可选 Fan + 可选 Floor Heat（Switch）。

## 安装
```bash
npm i -g homebridge-leax-thermo
# 或在 Homebridge UI 里搜索 “LEAX Thermostat” 安装
```

> 若你希望离线安装，也可把 .tgz 上传到主机后：
> `sudo npm install ./homebridge-leax-thermo-x.y.z.tgz --unsafe-perm`

## 配置（示例）
```json
{
  "platform": "LeaxThermoPlatform",
  "host": "192.168.8.206",
  "port": 23,
  "pollIntervalMs": 3000,
  "panels": [
    {
      "name": "客厅温控",
      "panelType": "05",
      "panelIdHex": "1E",
      "hasFloorHeat": true,
      "exposeFan": true
    }
  ]
}
```

## 功能点
- 目标温度 / 当前温度（°C ×10 编码）
- 开关（Off/Heat/Cool/Auto 映射）
- 风速（0低/1中/2高/3自动）→ 可选 Fanv2
- 地暖开关（可选 Switch）
- 轮询查询（0x87），解析上报（0x05 / 0x07），控制（0x86）

## 致谢
LEAX 开放 485 协议文档。
