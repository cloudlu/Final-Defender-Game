# 拟声素材（v9.68）

战斗拟声从 WebAudio 合成（`_formant`，v9.61）升级为真实人声采样，合成保留为兜底
（采样未加载/加载失败时自动回退）。

| 文件 | 用途 | 来源 | 许可 |
|---|---|---|---|
| zombie.mp3 | 敌人受击（enemyHurt） | [Mixkit "Exclamation of pain from a zombie"](https://mixkit.co/free-sound-effects/hurt/) (sfx #2207) | Mixkit Stock Asset Free License |
| creature.mp3 | 敌人击倒（enemyDown） | [Mixkit "Creature cry of hurt"](https://mixkit.co/free-sound-effects/hurt/) (sfx #2200) | 同上 |
| man.mp3 | 先锋官挨打（playerHurt） | [Mixkit "Man in pain"](https://mixkit.co/free-sound-effects/hurt/) (sfx #2203) | 同上 |

许可要点（https://mixkit.co/license/）：免费用于商业与非商业项目（含游戏）、不需署名、
不得作为素材原样转售/再分发。此处随游戏打包分发符合" incorporated into a larger work"。

接线：`AudioSystem.VOICE_SFX`（采样表）→ `_playVoiceSfx`（playVoice 采样通道，
voiceEnabled 门控 + BGM ducking）→ 失败回退 `_formant` 合成。
进战斗首次交互时 `audio._preloadVoiceSfx()` 预热（3 个文件共 ~116KB）。

## 技能音采样（v9.71）

技能音走**音效**通道（不受 🗣️ voiceEnabled 管辖，只受音效总开关），采样优先、合成兜底：

| 文件 | 用途 | 来源 | 截取 |
|---|---|---|---|
| boom2.mp3 | explode/rift/vehicle 爆炸 | [Mixkit "Explosion hit" #1278](https://mixkit.co/free-sound-effects/explosion/) | offset 0 / max 0.9s |
| explosion.mp3 | chainboom 连锁爆炸（被动） | [Mixkit "Explosion" #1274](https://mixkit.co/free-sound-effects/explosion/) | offset 0 / max 0.8s（v9.76：boom2 前 0.9s 是泵动枪节奏被玩家当"上膛"，连锁爆炸换真爆炸波形；13.4s 多变体拼接，取前 0.8s 主爆段） |
| zap2.mp3 | lightning/leapwave 电弧 | [Mixkit "Laser game whip" #1946](https://mixkit.co/free-sound-effects/sci-fi/) | offset 0 / max 0.45s |
| laser3.mp3 | laser/guided 激光 | [Mixkit "Laser cannon shot" #2783](https://mixkit.co/free-sound-effects/laser/) | offset 0 / max 1.2s |
| shotgun.mp3 | shootHeavy 温压弹发射 | [Mixkit "Game gun shot" #1662](https://mixkit.co/free-sound-effects/gun/) | offset 0 / max 0.45s（v9.73c：旧素材 "Shotgun long pump" #1670 泵动上膛声混淆，换干净单发枪声） |
| rocket.mp3 | cyclone 旋风 | [Mixkit "Fast rocket whoosh" #1490](https://mixkit.co/free-sound-effects/whoosh/) | offset 0 / max 1.2s |
| sparkle.mp3 | freeze/shootIce 冰系 | [Mixkit "Magic sparkle whoosh" #3005](https://mixkit.co/free-sound-effects/whoosh/) | 全长 0.18s |
| tank.mp3 | vehicle 装甲车 | [Mixkit "Very old war tank" #2754](https://mixkit.co/free-sound-effects/tank/) | offset 0.55 / max 1.1s（引擎轰鸣主力段） |
| rift.mp3 | rift 时空裂隙 | [Mixkit "Sci fi plasma gun power up" #3146](https://mixkit.co/free-sound-effects/sci-fi/) | offset 0.5 / max 1.8s（能量释放段） |
| wind.mp3 | airblade 压缩气刃 | [Mixkit "Wind in the top of the mountain" #1471](https://mixkit.co/free-sound-effects/wind/) | offset 0.1 / max 1.0s（风力主力段） |

注意：Mixkit **preview mp3 是多变体拼接**（页面标 0:01 实际解码可达 11s）——
`playVoice` 的 `offset`/`maxDuration` 截取播放，运行时截短用最好的一段。

