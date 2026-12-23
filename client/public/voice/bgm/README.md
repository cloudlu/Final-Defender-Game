# 背景音乐素材（v9.72）

战斗/菜单 BGM 从 WebAudio 程序化合成升级为真实音乐采样，**合成保留为垫底+兜底**：
`startBgm` 先起合成主题（零静音窗口），采样 mp3 加载完成后交叉淡入替换（`_swapSynthToTrack`）；
加载失败合成继续——不会出现"背景音乐没了"。

| 文件 | 主题（BGM_MOODS 值域） | 来源 | 许可 |
|---|---|---|---|
| wild.mp3 | wild 晴野（第 1/2/15 章） | [Mixkit "Games Music" #706](https://mixkit.co/free-stock-music/tag/action/) | Mixkit Stock Asset Free License |
| poison.mp3 | void 毒雾/异空间（第 3/9/10/17 章） | [Mixkit "Piano Horror" #671](https://mixkit.co/free-stock-music/tag/horror/) | 同上 |
| fire.mp3 | fire 火焰（第 4/6/7/16/18/20 章） | [Mixkit "Daredevil" #80](https://mixkit.co/free-stock-music/tag/action/) | 同上 |
| storm.mp3 | storm 风暴（第 5/8/12/19 章） | [Mixkit "K.O." #1068](https://mixkit.co/free-stock-music/tag/action/) | 同上 |
| ash.mp3 | city 废墟（第 11/13/14 章） | [Mixkit "Dark Shadows" #64](https://mixkit.co/free-stock-music/tag/horror/) | 同上 |
| menu.mp3 | menu 主菜单 | [Mixkit "Fright Night" #871](https://mixkit.co/free-stock-music/tag/adventure/) | 同上 |

许可要点（https://mixkit.co/license/）：免费用于商业与非商业项目（含游戏）、不需署名、
不得作为素材原样转售/再分发。随游戏打包分发符合 "incorporated into a larger work"。

接线：`AudioSystem.BGM_TRACKS`（key = `BGM_MOODS` 值域 + menu，缺 key 静默走合成）→
`startBgm` 合成垫底 → `_startBgmTrack` loadVoice → `_swapSynthToTrack`（旧总线 0.6s 淡出）→
`_playBgmBuffer`（loop + track.volume 独立 gain，ducking 走 `_bgmGain` 与合成同路径）。
文件较大（每首 3~4MB）按需加载：只拉当前主题那一首，浏览器缓存后二次进关零等待。
