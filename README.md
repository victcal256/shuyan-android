# 考研数学练习台

考研数学练习台是一款 Android 离线刷题应用。v2.5.2 内置 123 套试卷、2,679 道题。学习记录保存在设备上。

## 练习与复习

- 首页可设置每日作答目标，查看今天的作答次数、练习用时和学习统计。
- 在「自选组卷」里按试卷类型、科目、未做题、错题或收藏筛选，每次抽取 5、10、15 或 20 题。重复题目会合并，符合条件的题目较少时按实际数量组卷。
- 搜索题干或知识点后，可直接练习已显示的结果。练习过程中打开「题号」就能跳到下一道未答题。
- 在「已保存题单」里筛选、重命名、续练或删除题单。重练本组错题会另建一份题单，方便对照原有成绩。
- 「学习统计」默认展示正确率，可切换到作答次数。点柱子查看当期作答和答对次数，点科目进入专项练习。
- 在「我的 → 设置」中调整题目和解析字号，选择浅色、深色或跟随系统。
- 仅在「我的 → AI 助教 → 配置 API」中管理 DeepSeek API Key 和模型。
- 在题目中点「AI 解答」，可展开原题、选择提示或分步讲解、调整思考强度。快捷提问只填入草稿。发送后会将本题、参考解析和最近对话发给 DeepSeek，使用个人 API 额度。对话仅在本次打开应用期间保留。

## 安装与更新

从 [GitHub Releases](https://github.com/victcal256/shuyan-android/releases/latest) 下载 `shuyan-workbench.apk`。已安装的用户可在「我的 → 设置 → 检查更新」下载新版，再由 Android 确认覆盖安装。v2.5.2 沿用旧版题目编号和发行签名，支持原有题单、收藏和作答记录。

## 构建

使用 Python 3.11 或更高版本生成离线页面。

```powershell
python android/build_study_web.py demo.html --demo
```

Android 构建脚本适用于 Windows，需要 Android SDK Platform 34、Build Tools 34 和 JDK 17。将工具放在工作区的 `sdk/platforms/android-34`、`sdk/build-tools/android-14` 和 `sdk/jdk17/jdk-17.0.2`。在 Windows 路径仅含 ASCII 字符的工作区中运行，避免部分 SDK 工具无法打开路径。设置 `STUDY_SIGNING_KEYSTORE`、`STUDY_KEYSTORE_PASSWORD` 和 `STUDY_KEY_PASSWORD`，使用自己的签名密钥。

```powershell
python android/build_study.py 'D:\path\legacy.apk' 'D:\path\question-bank.sqlite'
```

旧版 APK 用于校验卷次和题号，保留已有题单关联的题目 ID。需要构建三道示例题的演示包时，显式传入 `--demo`。

```powershell
python android/build_study.py --demo
```

## 发布

递增 `android/StudioManifest.xml` 中的版本名和版本号，使用与上一版相同的发行签名构建。以 `v<versionName>` 建立正式 GitHub Release，上传 `shuyan-workbench.apk` 和对应的 `update.json`。

```powershell
python android/release_metadata.py shuyan-workbench.apk > update.json
```

更新程序检查版本号和 APK 大小，验证 SHA-256、包名、版本和签名后才打开系统安装界面。自行构建并签名的版本需要使用自己的更新源和签名发布后续版本。

## 许可证

项目原创源码采用 MIT 许可证。KaTeX、pako 和二维码组件按各自附带的许可证分发。题库数据库、旧安装包和签名密钥不纳入源码仓库。

