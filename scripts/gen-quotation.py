# -*- coding: utf-8 -*-
"""生成物业收费管理系统项目报价单（Word）。"""
from datetime import date
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

OUT = Path(__file__).resolve().parents[1] / "docs" / "物业收费管理系统-项目报价单.docx"
OUT_FALLBACK = Path(__file__).resolve().parents[1] / "docs" / "物业收费管理系统-项目报价单-新版.docx"

# —— 金额口径：基础方案恢复原价 10,400；仅新增域名+HTTPS 配置 ——
# 部署（内网PC+端口映射）不另加价，仍含在原 2.1「环境部署」¥400 内
SCHEME1 = 10_800  # 10,400 + 域名HTTPS 400
PAY_ADDON = 3_000
SCHEME2 = SCHEME1 + PAY_ADDON  # 13,800
MOBILE_ADDON = 2_000
AI_ADDON = 2_500
DEPLOY_ENV = 400  # 原部署费：含内网PC环境 + 端口映射联调，不加价
DEPLOY_DOMAIN_HTTPS = 400  # 仅此项为新增：首年域名注册 + HTTPS 配置
# 付款分期（基础方案，不含可选增项）
PHASE1 = 7_200
PHASE3_S1 = SCHEME1 - PHASE1  # 3,600
PHASE3_S2 = SCHEME2 - PHASE1 - PAY_ADDON  # 3,600


def set_run_font(run, name="宋体", size=10.5, bold=False, color=None):
    run.font.name = name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)
    run.font.size = Pt(size)
    run.bold = bold
    if color is not None:
        run.font.color.rgb = color


def add_para(
    doc,
    text,
    *,
    size=10.5,
    bold=False,
    align=WD_ALIGN_PARAGRAPH.LEFT,
    space_before=0,
    space_after=6,
    first_line=0,
):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.space_before = Pt(space_before)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
    if first_line:
        p.paragraph_format.first_line_indent = Cm(first_line)
    run = p.add_run(text)
    set_run_font(run, size=size, bold=bold)
    return p


def add_heading_cn(doc, text, size=14):
    return add_para(doc, text, size=size, bold=True, space_before=12, space_after=8)


def set_cell_text(cell, text, *, bold=False, size=9, align=WD_ALIGN_PARAGRAPH.LEFT):
    cell.text = ""
    p = cell.paragraphs[0]
    p.alignment = align
    run = p.add_run(text)
    set_run_font(run, size=size, bold=bold)


def shade_cell(cell, hex_color="D9E2F3"):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    shd = tcPr.makeelement(
        qn("w:shd"),
        {
            qn("w:val"): "clear",
            qn("w:color"): "auto",
            qn("w:fill"): hex_color,
        },
    )
    tcPr.append(shd)


def add_table(doc, headers, rows, col_widths=None):
    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    table.style = "Table Grid"
    for i, h in enumerate(headers):
        set_cell_text(table.rows[0].cells[i], h, bold=True, size=9, align=WD_ALIGN_PARAGRAPH.CENTER)
        shade_cell(table.rows[0].cells[i], "1F4E79")
        for p in table.rows[0].cells[i].paragraphs:
            for r in p.runs:
                set_run_font(r, size=9, bold=True, color=RGBColor(0xFF, 0xFF, 0xFF))
    for ri, row in enumerate(rows):
        for ci, val in enumerate(row):
            align = (
                WD_ALIGN_PARAGRAPH.CENTER
                if ci in (0, 1, 4, 5, 6, 7) and len(headers) == 8
                else WD_ALIGN_PARAGRAPH.LEFT
            )
            if len(headers) <= 4:
                align = WD_ALIGN_PARAGRAPH.LEFT
            set_cell_text(table.rows[ri + 1].cells[ci], str(val), size=9, align=align)
    if col_widths:
        for row in table.rows:
            for i, w in enumerate(col_widths):
                row.cells[i].width = Cm(w)
    return table


def yuan(n: int) -> str:
    return f"{n:,}"


def cn_amount(n: int) -> str:
    """简易大写（本报价固定金额用映射，避免复杂转换错误）。"""
    mapping = {
        10800: "人民币壹万零捌佰元整",
        13800: "人民币壹万叁仟捌佰元整",
        10400: "人民币壹万零肆佰元整",
        13400: "人民币壹万叁仟肆佰元整",
    }
    return mapping.get(n, f"人民币{n}元整")


def scheme_rows_base():
    return [
        [
            "一、软件交付",
            "1.1",
            "系统软件许可与版本交付",
            "物业收费管理系统使用权；含管理端、业主端基础能力（查询/欠费）、多项目扩展；交付可运行版本及部署说明；不含在线支付",
            "1",
            "套",
            "5,000",
            "5,000",
        ],
        [
            "一、软件交付",
            "1.2",
            "本地业务规则配置",
            "费用参数、房屋性质计费、空置优惠策略、交房/押金等本地口径配置与联调确认",
            "1",
            "项",
            "800",
            "800",
        ],
        [
            "一、软件交付",
            "1.3",
            "单据与打印样式配置",
            "收款单双联打印、金额大写、备注口径等按需方习惯调整（标准范围内）",
            "1",
            "项",
            "200",
            "200",
        ],
        [
            "二、实施服务",
            "2.1",
            "环境部署与上线准备（内网PC）",
            "在需方自购的台式/迷你主机上完成运行环境安装、进程守护与开机自启、访问地址与备份说明；"
            "含路由器端口映射（或等效方案）联调指导，使系统可从外网访问。"
            "按低成本内网部署，不强制云服务器；主机硬件需方自购，本项不另加价（维持原部署口径）。",
            "1",
            "项",
            yuan(DEPLOY_ENV),
            yuan(DEPLOY_ENV),
        ],
        [
            "二、实施服务",
            "2.2",
            "组织权限与账号初始化",
            "公司/项目/角色权限初始化，管理员与收费员账号开通指导",
            "1",
            "项",
            "200",
            "200",
        ],
        [
            "二、实施服务",
            "2.3",
            "期初客户档案导入协助",
            "提供 Excel 模板；协助导入房号、业主、面积、物业费起始日期、已缴月数、房屋状态等",
            "1",
            "项",
            "800",
            "800",
        ],
        [
            "二、实施服务",
            "2.4",
            "期初交房与押金数据导入",
            "协助导入交房时间、装修押金余额等期初字段，并完成导入校验与问题清单反馈",
            "1",
            "项",
            "400",
            "400",
        ],
        [
            "二、实施服务",
            "2.5",
            "操作培训（远程）",
            "面向管理员/收费员远程培训 1～2 次，含核心流程演示与答疑",
            "1",
            "项",
            "400",
            "400",
        ],
        [
            "二、实施服务",
            "2.6",
            "试运行辅导",
            "上线后约 2～4 周远程辅导，协助首批缴费、统计核对与流程问题处理",
            "1",
            "项",
            "200",
            "200",
        ],
        [
            "二、实施服务",
            "2.7",
            "域名注册（首年）与 HTTPS 站点配置",
            "代办/协助注册业务域名（首年注册费已含在本项，常见 .com/.cn 约数十元，余量为配置人工）；"
            "配置 HTTPS 访问（优先免费证书自动续期），管理端与业主端以 https://域名 对外提供服务；"
            "缴费二维码指向正式域名，微信内扫码打开更顺畅、不出现「不安全」提示。"
            "次年及以后域名续费按注册商实价另计（约 ¥60～100/年），不在本项内。",
            "1",
            "项",
            yuan(DEPLOY_DOMAIN_HTTPS),
            yuan(DEPLOY_DOMAIN_HTTPS),
        ],
        [
            "三、运维服务",
            "3.1",
            "首年运维服务费",
            "自稳定运行验收之日起 12 个月：远程答疑、缺陷修复、参数类小调整（合计约不超过 5 人天）；不含新模块开发",
            "1",
            "年",
            "2,000",
            "2,000",
        ],
    ]


def main():
    doc = Document()
    for section in doc.sections:
        section.top_margin = Cm(2.0)
        section.bottom_margin = Cm(2.0)
        section.left_margin = Cm(2.2)
        section.right_margin = Cm(2.2)

    add_para(doc, "项目报价单", size=18, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4)
    add_para(
        doc,
        "物业收费管理系统（定制交付 · 双方案 + 可选增项）",
        size=12,
        bold=True,
        align=WD_ALIGN_PARAGRAPH.CENTER,
        space_after=12,
    )

    meta = doc.add_table(rows=4, cols=4)
    meta.style = "Table Grid"
    meta_data = [
        ["报价单编号", "PMS-QT-2026-002", "报价日期", f"{date.today().year}年{date.today().month}月{date.today().day}日"],
        ["供　方", "易凯", "需　方", "株洲卓信物业管理有限责任公司"],
        ["项目名称", "物业收费管理系统定制交付与实施（含内网PC部署 / 可选移动端与AI）", "", ""],
        ["报价有效期", "自出具之日起 15 日内有效", "币　　种", "人民币（元）"],
    ]
    for r, row in enumerate(meta_data):
        for c, val in enumerate(row):
            set_cell_text(meta.rows[r].cells[c], val, bold=(c % 2 == 0), size=9)
    meta.rows[2].cells[1].merge(meta.rows[2].cells[3])
    doc.add_paragraph()

    add_heading_cn(doc, "一、项目说明")
    add_para(
        doc,
        "本报价针对需方物业收费业务数字化需求，提供可独立部署的物业收费管理系统定制交付，覆盖多项目管理、客户档案、"
        "交房缴费、物业费续费、其他收费、收款单据、统计报表、权限管理及业主端能力。提供两个基础可选方案："
        "方案一不含业主端在线支付（线下/窗口收费）；方案二在方案一基础上增加业主端微信支付对接。"
        "部署默认采用低成本方式：需方自购 PC/迷你主机放公司内网作服务器，通过路由器端口映射对外访问"
        "（部署人工仍按原报价口径，不另加价）；另增加域名注册与 HTTPS 配置，便于微信扫码打开缴费页。"
        "主机硬件费需方自购。另提供两项可选增项：①管理端移动端体验适配；②AI 智能问数模块（对接 DeepSeek API）。"
        "付款按三期推进：一期可收费上线 → 二期业主端支付（仅方案二）→ 三期稳定运行验收。",
        first_line=0.74,
    )

    add_heading_cn(doc, "二、部署方式说明（推荐：公司内网自购 PC）")
    add_para(
        doc,
        "为控制长期成本，本项目推荐「公司内部主机 + 端口映射 + 域名 HTTPS」部署，不强制上云：",
        bold=True,
    )
    add_table(
        doc,
        ["方式", "费用构成", "适用说明"],
        [
            [
                "推荐：自购 PC + 端口映射 + 域名 HTTPS",
                f"主机硬件需方自购（参考 ¥2,000～4,000，一次性）；"
                f"部署与端口映射联调已含在原「环境部署」¥{yuan(DEPLOY_ENV)}（不另加价）；"
                f"另计域名(首年)与 HTTPS 配置 ¥{yuan(DEPLOY_DOMAIN_HTTPS)}；无月租云主机费",
                "微信扫码走 https://域名，体验更好；适合有宽带可做端口映射的公司内网",
            ],
            [
                "备选：云服务器",
                "云主机/带宽按云厂商月租或年付，费用较高，本报价不含；若改上云可另议",
                "无公网条件、或不便维护公司主机时再考虑",
            ],
        ],
    )
    add_para(
        doc,
        "说明：自购主机建议 8G 内存及以上、SSD；需保持通电联网；路由器由需方提供并可登录配置。"
        "HTTPS 优先使用免费证书自动续期；若选用商用证书，证书费实报实销。"
        "次年域名续费约 ¥60～100/年（按注册商实价），不在首年本报价重复收取。"
        "固定公网 IP、企业专线等如需办理，第三方费用实报实销或需方自办。",
        space_before=8,
        size=9.5,
    )

    add_heading_cn(doc, "三、方案对比（请勾选其一）")
    add_table(
        doc,
        ["对比项", "方案一：不含业主端在线支付", "方案二：含业主端支付系统"],
        [
            ["首年基础费用合计", f"¥{yuan(SCHEME1)}", f"¥{yuan(SCHEME2)}"],
            [
                "能力范围",
                "管理端全功能 + 业主端查询/欠费展示；收费以窗口/线下为主",
                "方案一全部能力 + 业主端在线缴费（微信支付）及基础对账",
            ],
            [
                "部署",
                "内网PC+端口映射（原部署费口径）+ 域名(首年)与 HTTPS；硬件自购",
                "同左；支付另需商户资质与公网 HTTPS 回调可达",
            ],
            [
                "支付通道",
                "不含商户对接；后续如需可按增项升级为方案二",
                f"含微信商户正式对接（本方案已含 ¥{yuan(PAY_ADDON)}）",
            ],
            ["勾选确认", "□ 选用方案一", "□ 选用方案二"],
        ],
    )
    add_para(
        doc,
        f"大写金额：方案一 {cn_amount(SCHEME1)}；方案二 {cn_amount(SCHEME2)}"
        f"（= 方案一 ¥{yuan(SCHEME1)} + 业主端支付 ¥{yuan(PAY_ADDON)}）。"
        f"可选增项见第六节，勾选后累加。主机硬件费另计；相对原基础价 ¥10,400，本报价仅新增域名 HTTPS ¥{yuan(DEPLOY_DOMAIN_HTTPS)}。",
        space_before=8,
    )

    soft = 6000
    # 原实施 2,400 + 域名 400 = 2,800
    impl = DEPLOY_ENV + 200 + 800 + 400 + 400 + 200 + DEPLOY_DOMAIN_HTTPS
    ops = 2000
    add_heading_cn(doc, f"四、方案一费用明细（不含业主端在线支付 · 合计 ¥{yuan(SCHEME1)}）")
    t1 = add_table(
        doc,
        ["类别", "序号", "费用项目", "服务内容说明", "数量", "单位", "单价(元)", "金额(元)"],
        scheme_rows_base(),
    )
    r = t1.add_row()
    set_cell_text(
        r.cells[0],
        f"分类小计：软件交付 ¥{yuan(soft)}　｜　实施服务 ¥{yuan(impl)}　｜　运维服务 ¥{yuan(ops)}"
        f"（其中 2.1 部署 ¥{yuan(DEPLOY_ENV)} + 2.7 域名HTTPS ¥{yuan(DEPLOY_DOMAIN_HTTPS)}）",
        bold=True,
        size=9,
    )
    for i in range(1, 8):
        r.cells[0].merge(r.cells[i])
    r2 = t1.add_row()
    set_cell_text(r2.cells[0], f"本方案合计（大写：{cn_amount(SCHEME1)}）", bold=True, size=9)
    for i in range(1, 7):
        r2.cells[0].merge(r2.cells[i])
    set_cell_text(r2.cells[7], yuan(SCHEME1), bold=True, size=9, align=WD_ALIGN_PARAGRAPH.CENTER)

    add_heading_cn(doc, f"五、方案二费用明细（含业主端支付系统 · 合计 ¥{yuan(SCHEME2)}）")
    add_para(
        doc,
        f"方案二 = 方案一全部内容 + 下列支付模块（¥{yuan(PAY_ADDON)}）。"
        "通道手续费由微信支付等机构按费率另行向商户收取，不含在本报价内。"
        "微信支付回调需外网 HTTPS 可达，与 2.1 端口映射及 2.7 域名 HTTPS 配合完成。",
    )
    scheme2_rows = scheme_rows_base() + [
        [
            "四、支付对接",
            "4.1",
            "业主端微信支付系统对接",
            "微信商户号对接、业主端在线缴费、支付结果回调入账、基础对账与联调；需方提供已开通的商户资质与必要资料",
            "1",
            "项",
            yuan(PAY_ADDON),
            yuan(PAY_ADDON),
        ],
    ]
    t2 = add_table(
        doc,
        ["类别", "序号", "费用项目", "服务内容说明", "数量", "单位", "单价(元)", "金额(元)"],
        scheme2_rows,
    )
    r = t2.add_row()
    set_cell_text(
        r.cells[0],
        f"分类小计：软件交付 ¥{yuan(soft)}　｜　实施服务 ¥{yuan(impl)}　｜　运维服务 ¥{yuan(ops)}"
        f"　｜　支付对接 ¥{yuan(PAY_ADDON)}",
        bold=True,
        size=9,
    )
    for i in range(1, 8):
        r.cells[0].merge(r.cells[i])
    r2 = t2.add_row()
    set_cell_text(r2.cells[0], f"本方案合计（大写：{cn_amount(SCHEME2)}）", bold=True, size=9)
    for i in range(1, 7):
        r2.cells[0].merge(r2.cells[i])
    set_cell_text(r2.cells[7], yuan(SCHEME2), bold=True, size=9, align=WD_ALIGN_PARAGRAPH.CENTER)

    add_heading_cn(doc, "六、可选增项（可单独勾选，与方案一/二叠加）")
    add_para(
        doc,
        "下列两项为体验与决策能力升级，可分期实施。勾选后金额与基础方案累加计入合同总额。",
    )
    add_table(
        doc,
        ["勾选", "序号", "费用项目", "服务内容说明", "数量", "单位", "单价(元)", "金额(元)"],
        [
            [
                "□",
                "5.1",
                "管理端移动端体验适配",
                "面向手机/平板的管理端体验优先改造：默认全屏展示业务内容、不常驻侧栏；右上角菜单图标点开展开导航，点选后自动收起；"
                "关键流程（交房/续费/单据/档案/统计等）触控友好与窄屏布局优化；桌面端能力保持不变。不含重新设计业主端 H5。",
                "1",
                "项",
                yuan(MOBILE_ADDON),
                yuan(MOBILE_ADDON),
            ],
            [
                "□",
                "5.2",
                "AI 智能问数模块",
                "管理端「一句话查数」：老板/管理员自然语言查询授权范围内经营数据（欠费、缴费记录、押金、今日收款等）；"
                "按账号权限与项目范围隔离。对接 DeepSeek API（推荐 deepseek-flash）；含问答界面与安全查询编排。"
                "模型调用费按 DeepSeek 官方计量另计，不含在本项开发费内。",
                "1",
                "项",
                yuan(AI_ADDON),
                yuan(AI_ADDON),
            ],
        ],
    )
    add_para(
        doc,
        f"增项小计参考：仅移动端 ¥{yuan(MOBILE_ADDON)}；仅 AI ¥{yuan(AI_ADDON)}；两项同选 ¥{yuan(MOBILE_ADDON + AI_ADDON)}。"
        f"示例：方案一 + 两项增项 = ¥{yuan(SCHEME1 + MOBILE_ADDON + AI_ADDON)}；"
        f"方案二 + 两项增项 = ¥{yuan(SCHEME2 + MOBILE_ADDON + AI_ADDON)}（均不含自购主机硬件）。",
        space_before=8,
        bold=True,
    )

    add_heading_cn(doc, "七、AI 模块费用说明（DeepSeek API）")
    add_para(
        doc,
        "AI 问数模块开发交付费见 5.2。上线后 Token 费用由需方 DeepSeek 账号按官方价格支付（可自充或委托代充实报实销）。"
        "推荐 deepseek-flash。价格以官网为准：https://api-docs.deepseek.com/zh-cn/quick_start/pricing/",
    )
    add_para(doc, "参考刊例（元 / 百万 tokens；工作日 9:00–12:00、14:00–18:00 为高峰，其余为空闲）：", size=9.5)
    add_table(
        doc,
        ["计费项", "空闲时段", "高峰时段", "说明"],
        [
            ["输入 · 缓存命中", "0.02 元", "0.04 元", "重复上下文可大幅降本"],
            ["输入 · 缓存未命中", "1 元", "2 元", "首次/新问题输入"],
            ["输出", "4 元", "8 元", "模型回答内容"],
            ["并发限制", "约 2500", "—", "以官网限速规则为准"],
        ],
    )
    add_para(
        doc,
        "用量粗算：老板日均约 20 次问数时，月费通常数元至数十元；建议首年预充值 ¥200～500。"
        "本报价不含包年无限量 Token。",
        space_before=8,
    )

    add_heading_cn(doc, "八、付款方式（三期）")
    add_para(
        doc,
        "基础方案按三期支付。可选增项建议随一期实施：增项金额 70% 并入一期、30% 并入三期；"
        "若验收后再做增项，按书面增项单「开工 50% / 验收 50%」支付。",
    )
    add_table(
        doc,
        ["期次", "阶段说明", "方案一金额", "方案二金额"],
        [
            [
                "一期",
                "不含支付：内网PC部署与域名 HTTPS 完成，窗口/线下可收费上线\n"
                "（「可收费上线」后 3 个工作日内支付）",
                f"¥{yuan(PHASE1)}",
                f"¥{yuan(PHASE1)}",
            ],
            [
                "二期",
                "含支付：业主端微信支付开通并可用\n（仅方案二；开通可用后 3 个工作日内支付）",
                "—（本方案不含）",
                f"¥{yuan(PAY_ADDON)}",
            ],
            [
                "三期",
                "稳定运行：试运行约 2～4 周并书面验收\n（尾款；支付后起算首年运维 12 个月）",
                f"¥{yuan(PHASE3_S1)}",
                f"¥{yuan(PHASE3_S2)}",
            ],
            [
                "合计",
                "首年基础费用合计（不含第六节可选增项、不含主机硬件）",
                f"¥{yuan(SCHEME1)}",
                f"¥{yuan(SCHEME2)}",
            ],
        ],
    )
    add_para(
        doc,
        "说明：若先签方案一后续升级支付，按二期金额计取；次年运维按年预付；其他增项以书面报价为准。",
        space_before=8,
    )

    add_heading_cn(doc, "九、后续年度及增项标准")
    add_table(
        doc,
        ["项目", "收费标准", "说明"],
        [
            ["次年及以后运维服务费", "¥2,000 / 年", "远程支持、缺陷修复、功能小改（约每年不超过 5 人天）；不含新模块"],
            ["方案一升级为含支付", f"¥{yuan(PAY_ADDON)} / 次", "与方案二「4.1」同口径；通道费率另计"],
            ["管理端移动端体验适配", f"¥{yuan(MOBILE_ADDON)} / 次", "与第六节 5.1 同口径"],
            ["AI 智能问数模块", f"¥{yuan(AI_ADDON)} / 次", "与第六节 5.2 同口径；API 另计"],
            ["域名续费（次年及以后）", "约 ¥60～100 / 年", "按注册商实价；首年已含于 2.7"],
            ["更换主机 / 迁移重装部署", "¥400～800 / 次", "含环境重装；证书视现场另计"],
            ["上门服务", "¥800 / 天 + 差旅实报", "培训或驻场；优先远程"],
            ["数据库升级（如迁 PostgreSQL）", "¥2,000～3,000 / 次", "户数或并发明显增长时可选"],
            ["改上云服务器部署", "面议", "云主机月租/年付由需方承担"],
        ],
    )

    add_heading_cn(doc, "十、服务范围界定")
    add_para(doc, "（一）费用包含", bold=True)
    for line in [
        "方案对应范围内的软件交付；",
        "公司内网自购 PC 环境部署与端口映射联调（2.1，按原部署费用口径）；",
        "域名注册（首年）与 HTTPS 站点配置，支持微信扫码访问正式域名（2.7）；",
        "按需方确认的业务规则完成系统配置；",
        "期初 Excel 导入协助与校验指导；",
        "组织权限初始化、远程操作培训及试运行辅导；",
        "稳定运行验收后 12 个月运维服务（3.1）；",
        "方案二另含业主端微信支付对接与基础对账联调；",
        "若勾选 5.1 / 5.2：对应移动端适配或 AI 问数开发（不含 DeepSeek 充值）。",
    ]:
        add_para(doc, "• " + line, space_after=2)
    add_para(doc, "（二）费用不包含", bold=True, space_before=8)
    for line in [
        "自购 PC/迷你主机、UPS、显示器等硬件购置费（需方自购）；",
        "云服务器、带宽月租、短信、支付通道手续费、DeepSeek API Token 等第三方费用；",
        "次年及以后域名续费（首年已含于 2.7）；商用 SSL 证书（若不用免费证书）实报实销；",
        "运营商固定公网 IP、企业专线等（如需，实报实销或需方自办）；",
        "新模块/新系统开发（报修、巡检、仓储等另计，已列增项除外）；",
        "智能门禁、道闸、水电表等硬件及对接；",
        "大批量纸质台账人工录入代做；",
        "方案一不含业主端在线支付；未勾选时不含移动端专项适配与 AI 模块。",
    ]:
        add_para(doc, "• " + line, space_after=2)

    add_heading_cn(doc, "十一、系统容量说明（供参考）")
    add_para(
        doc,
        "本系统支持一个物业公司管理多个小区/项目，适合县城物业常见规模（约十余个小区、数千户）。"
        "内网 PC 部署即可满足一期使用；若后续户数或并发显著增长，可升级数据库或迁云，费用按第九节另行计取。",
        first_line=0.74,
    )

    add_heading_cn(doc, "十二、其他约定")
    for i, line in enumerate(
        [
            "本报价为不含税价格；如需开具发票，税费另行协商或按实际税负计取。",
            "需求范围以双方确认的功能清单、所选方案、可选增项勾选及验收标准为准；超出范围按第九节执行。",
            "供方对交付软件提供使用权；源码是否交付及知识产权归属以正式合同约定为准。",
            "内网主机需保持通电联网；因断电、断网、路由器改密、运营商回收端口等导致不可用的，供方远程协助恢复按运维约定执行，硬件损坏更换由需方负责。",
            "AI 模块输出仅供经营辅助，重要决策以系统正式报表/单据为准；需方应妥善保管 API 密钥。",
            "本报价单为商务要约基础文件，最终权利义务以双方签署的正式合同为准。",
        ],
        start=1,
    ):
        add_para(doc, f"{i}. {line}", space_after=4)

    add_heading_cn(doc, "十三、确认签章")
    add_para(doc, f"已选基础方案：□ 方案一（¥{yuan(SCHEME1)}）　　□ 方案二（¥{yuan(SCHEME2)}）")
    add_para(
        doc,
        f"已选可选增项：□ 5.1 管理端移动端体验适配（¥{yuan(MOBILE_ADDON)}）　　"
        f"□ 5.2 AI 智能问数模块（¥{yuan(AI_ADDON)}，API 另计）",
    )
    add_para(
        doc,
        f"部署确认：☑ 公司内网自购PC + 端口映射（含于 2.1 ¥{yuan(DEPLOY_ENV)}）"
        f" + 域名HTTPS（2.7 ¥{yuan(DEPLOY_DOMAIN_HTTPS)}）；硬件自购　　□ 改上云（另议）",
    )
    add_para(
        doc,
        "合同总额（基础方案 + 已勾选增项，不含主机硬件）预填：¥____________　（大写：________________）",
        space_after=12,
    )
    add_para(doc, "（本报价单一式两份，供需双方各执一份，具同等效力。）", size=9.5)

    sign = doc.add_table(rows=2, cols=2)
    sign.style = "Table Grid"
    set_cell_text(sign.rows[0].cells[0], "供方确认", bold=True, size=10, align=WD_ALIGN_PARAGRAPH.CENTER)
    set_cell_text(sign.rows[0].cells[1], "需方确认", bold=True, size=10, align=WD_ALIGN_PARAGRAPH.CENTER)
    set_cell_text(
        sign.rows[1].cells[0],
        "授权代表签字：______________\n\n日期：______年____月____日\n\n（盖章）",
        size=10,
    )
    set_cell_text(
        sign.rows[1].cells[1],
        "授权代表签字：______________\n\n日期：______年____月____日\n\n（盖章）",
        size=10,
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    try:
        doc.save(OUT)
        print(f"Wrote {OUT}")
    except PermissionError:
        doc.save(OUT_FALLBACK)
        print(f"原文件被占用，已写入 {OUT_FALLBACK}")
    print(
        f"SCHEME1={SCHEME1} SCHEME2={SCHEME2} mobile={MOBILE_ADDON} ai={AI_ADDON} "
        f"deploy={DEPLOY_ENV}+domain={DEPLOY_DOMAIN_HTTPS}"
    )


if __name__ == "__main__":
    main()
