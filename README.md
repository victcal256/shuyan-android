# 考研数学练习台

考研数学练习台支持在 Android 上逐题练习、续练已保存题单、查看学习统计，以及管理错题和收藏。学习记录保存在设备上。v2.4.41 安装包内置 123 套试卷、2,679 道题，支持离线练习。

## 安装与更新

从 [GitHub Releases](https://github.com/victcal256/shuyan-android/releases) 下载 `shuyan-workbench.apk`。在应用中打开「我的 → 设置 → 检查更新」，即可检查和下载新版。下载后由 Android 确认覆盖安装。v2.4.41 保留了 v2.4.38 的题目编号，原题单可以继续关联到对应题目。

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
