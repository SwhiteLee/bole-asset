发布到公司服务器时读 release/发布规矩.md。先明确目标环境。内测只用项目根目录的 `npm run build`、`npm run test:lab`、`npm run publish:lab`，按顺序执行，任何一步失败就停止发布。最后一步仅在用户明确要求发布内测时执行。它校验同一份 .lab 构建、测试记录和目标，进入暂存的 release 目录执行公司原版 `python publish.py --lab`。省略 --lab 可能直接更新正式版。仅收到内测要求时禁止发布正式版、提交上架或覆盖 GitHub main。

开发基线为 src、public、tools 以及 release 下的 Python 后端、配置和依赖。请勿用历史发布包覆盖源码。当前构建位于 .lab/current 指向的目录，source.zip 含可编辑源码和清单。发布后核对回执链接、头像菜单版本和 version.json。登录页无法证明应用版本。不要打印 .env 或钥匙。

本机回归用 Chrome、Playwright、Python 依赖和同级项目中的测试模型（路径见 tools/test_lab.py）。测试只启动回环地址的临时服务，独立模拟 Share 与账号。模型、账号数据和截图不进入发布包。

页面后端在 release/app.py，依赖见 release/requirements.txt。运行开发版时先用 `python app.py` 启动后台（默认端口 8000），再在根目录用 `npm run dev` 启动前端。

中枢为已获批的 Share 素材库提供只读挂载。设置页通过官方模板检测 release/app.json 中已申报的素材库。新增素材库的申请仍由发布流程提交。应用发布者可通过右上角「设置」管理多个素材库、多级分类和查看名单。每个素材库使用一个已获批 Share 内的目录，应用查看名单适用于所有素材库。中枢设为只读的账号不能修改设置。设置保存在 `APP_DATA_DIR` 中。已有的 `ASSET_VIEWERS` 邮箱作为首次保存前的初始名单。

人员选择器通过官方模板读取北京和成都海外市场通讯录，这两份资源分别由中枢批准。仅在本地测试时使用 `HUB_TEST_USER` 模拟公司登录。

设置中的「新增」只编辑一条新建草稿，点击「保存设置」才创建。发布者可在「外观」修改全站强调色，默认使用 #3249dc。
