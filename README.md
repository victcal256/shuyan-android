# 考研数学练习台

考研数学练习台是一款 Android 离线刷题应用。v2.5.6 使用 PDF 重建的 146 套试卷，共 3,135 道题。学习记录保存在设备上。

## 练习与复习

- 首页可设置每日作答目标，查看今天的作答次数、练习用时和学习统计。
- 在「自选组卷」里按试卷类型、科目、未做题、错题或收藏筛选，每次抽取 5、10、15 或 20 题。重复题目会合并，符合条件的题目较少时按实际数量组卷。
- 搜索题干或知识点后，可直接练习已显示的结果。练习过程中打开「题号」就能跳到下一道未答题。
- 在「已保存题单」里筛选、重命名、续练或删除题单。重练本组错题会另建一份题单，方便对照原有成绩。
- 「学习统计」默认展示正确率，可切换到作答次数。点柱子查看当期作答和答对次数，点科目进入专项练习。
- 在「我的 → 设置」中调整题目和解析字号，选择浅色、深色或跟随系统。
- 仅在「我的 → AI 助教 → 配置 API」中管理模型与 API Key。支持 DeepSeek 和自定义服务，密钥分开保存在本机。
- 自定义服务支持兼容 OpenAI 的 HTTPS Chat Completions 流式接口，填写基础地址或完整聊天地址、模型 ID 和密钥。换地址需重新填写密钥。自定义模型仅发送文字，思考强度由服务端决定。
- 在题目中点「AI 解答」，可展开原题、选择提示或分步讲解、调整思考强度。快捷提问只填入草稿。发送后会将本题、参考解析和最近对话发给当前选定的服务，请确认信任该服务。对话仅在本次打开应用期间保留。
- 长按回答打开菜单，选择「选择文本」，或点回答下方的选取图标。轻点选句，拖动两端调整选区，再点「引用文本」。引用会插入光标处，可以在同一条消息中穿插多段引用和提问。点引用可查看原文，发送前可单独移除。引用默认开启「分支追问」。也可以点某条回答下方的「追问」从那里继续，或用输入框里的开关从主线另开分支。关掉开关会回到主线，保留已选引用。分支只读取上级对话，主线不带入分支回答。回答结束后可逐层折叠和展开分支，折叠卡片保留引用摘要与提问。最新回答支持重新生成，会再次使用个人 API 额度。

## 安装与更新

从 [GitHub Releases](https://github.com/victcal256/shuyan-android/releases/latest) 下载 `shuyan-workbench.apk`。已安装的用户可在「我的 → 设置 → 检查更新」下载新版，再由 Android 确认覆盖安装。2008—2026 年数学一至三沿用原有的试卷 ID 和题序。选项顺序可能变化，历史成绩按当时判分保留。更早的卷次改用按年份和科目标识的新编号，旧记录留在设备上，无法匹配的题目不会加入新练习。

## 题库

本版按本地清单中的 586 份 PDF 重建。每对普通版和打印版只收录一次。146 份原题与对应的答案卷可配对，2000 年数学四只提供了答案卷和打印版，20 条解答单独保存在数据库中。早年试卷按大题结构编号，独立的填空、选择、判断按小题计数，解答题的子问随主问题保留。

题干和解答按原卷坐标生成矢量图，点按可放大。中文正文尽量保留为文字，数学符号和图形使用原始轮廓。检索和纯文字模型使用从 PDF 提取的文字，公式结构可能不全。知识点由关键词自动分类，可能有误。部分选择题原卷只提供答案。

导出 PDF 时按 A4 实测题目高度。短题尽量整题保留，长解析可在原卷行间空白处分页，续页标明出处。Word 同时嵌入 SVG 和兼容旧版阅读器的 PNG，公式保留原卷外观，不能逐项编辑。视觉模型继续使用 PNG。

生成数据库需要含有“清单.csv”和原始目录结构的资料目录。使用 Python 3.11 或更新版本，输出文件名需尚未使用。

~~~powershell
python -m pip install PyMuPDF==1.26.7 Pillow
python android/pdf_bank.py 'D:\path\考研数学真题PDF' 'D:\path\kaoyan_math_pdf.sqlite'
python android/build_study_web.py dist/web/index.html --database 'D:\path\kaoyan_math_pdf.sqlite'
~~~

已有 v2.5.5 的 PDF 题库时，可以保留旧库，利用相同的原始 PDF 生成带矢量内容的新库。后续构建时将数据库路径指向新文件。旧库仍可构建，但仅含位图。

~~~powershell
python android/pdf_vectors.py 'D:\path\考研数学真题PDF' 'D:\path\kaoyan_math_pdf.sqlite' 'D:\path\kaoyan_math_print.sqlite'
~~~

在 Windows 上用 Edge 和支持 WebSocket 的 Node.js 运行全卷分页检查及界面回归测试。

~~~powershell
node android/test_study.mjs dist/web/index.html dist/test-results --check-print
~~~

构建网页后请保留同目录的 bank 图片目录。数据库保存每份文件的 SHA-256、题目、解析、页码和裁剪位置。题库与原始资料的使用和分发权限需分别确认。

## 构建

使用 Python 3.11 或更高版本生成离线页面。

```powershell
python android/build_study_web.py demo.html --demo
```

Android 构建脚本适用于 Windows，需要 Android SDK Platform 34、Build Tools 34 和 JDK 17。将工具放在工作区的 `sdk/platforms/android-34`、`sdk/build-tools/android-14` 和 `sdk/jdk17/jdk-17.0.2`。在 Windows 路径仅含 ASCII 字符的工作区中运行，避免部分 SDK 工具无法打开路径。设置 `STUDY_SIGNING_KEYSTORE`、`STUDY_KEYSTORE_PASSWORD` 和 `STUDY_KEY_PASSWORD`，使用自己的签名密钥。

```powershell
python android/build_study.py 'D:\path\kaoyan_math_pdf.sqlite'
```

正式构建只读取新生成的 PDF 数据库并逐张校验打包后的题图。需要构建三道示例题的演示包时，显式传入 `--demo`。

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

