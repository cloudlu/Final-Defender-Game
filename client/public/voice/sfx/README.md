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
