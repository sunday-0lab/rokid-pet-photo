# 宠物拍照 · Rokid Glasses Cloud-Synced Pet Postcard Agent

## Identity
- **Name**: 宠物拍照
- **Version**: 2.1.0
- **Target**: Rokid Glasses (Monochrome-Green 480x352 Optical HUD, Ink 0.21)
- **Description**: 独立宠物拍照与成长明信片智能体。宠物档案统一在电脑/云端维护，眼镜端打开即语音提示「请报宠物姓名」，直接调取云端档案并自动填充时间与基础资料；支持语音直控拍照（3 轮固定模板确认：当前项目 / 今日心情 / 亮点与奖励健康备注）→ 云端即时生成成长明信片 → 眼镜头显先预览（通过则保留，不通过则重拍）；录像采用方案 A：语音喊「开始录像」，录制期间保留原声并通过屏幕文字提示使用右侧镜腿按键停止。

## Capabilities
- **Permissions**:
  - `CAMERA` (ImageCapture.takePhoto 静默拍照与 MediaRecorder 视频录制)
  - `RECORD_AUDIO` (SpeechRecognitionSession VAD 佩戴者拾音与多轮模板语音确认)
  - `GEOLOCATION` (WGS-84 经纬度坐标采集与 Geocoder 逆地理编码)
  - `INTERNET` (拉取云端宠物档案、即时请求明信片预览与提交归档、上传素材生成 12s 短片)
