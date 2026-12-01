# -*- coding: utf-8 -*-
"""生成《物业收费管理系统-项目报价单》docx（两方案 + 三期付款）"""
from __future__ import annotations

import os
from datetime import date

from docx import Document
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(OUT_DIR, "物业收费管理系统-项目报价单.docx")

# —— 金额口径（与需方最新确认一致）——
SCHEME_A_TOTAL = 10_400  # 方案一：不含业主端在线支付
PAYMENT_MODULE = 4_000  # 业主端支付系统（微信商户对接）
SCHEME_B_TOTAL = SCHEME_A_TOTAL + PAYMENT_MODULE  # 方案二：含支付

# 三期拆分（两方案共用一期/三期金额；方案二另收二期支付模块款）
PHASE1 = 7_000  # 一期：不含支付的基础系统上线可收费
PHASE2 = PAYMENT_MODULE  # 二期：业主端支付开通（仅方案二）
PHASE3_A = SCHEME_A_TOTAL - PHASE1  # 方案一尾款：3,400
PHASE3_B = SCHEME_B_TOTAL - PHASE1 - PHASE2  # 方案二尾款：3,400


def set_run_font(run, name="宋体", size=11, bold=False, color=None):
    run.bold = bold
    run.font.size = Pt(size)
    run.font.name = name
    r_pr = run._element.get_or_add_rPr()
    r_fonts = r_pr.get_or_add_rFonts()
    r_fonts.set(qn("w:eastAsia"), name)
    if color:
        run.font.color.rgb = RGBColor(*color)


def add_para(
    doc,
    text,
    *,
    size=11,
    bold=False,
    align="left",
    space_after=6,
    space_before=0,
    name="宋体",
    color=None,
):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.space_before = Pt(space_before)
    p.paragraph_format.line_spacing = 1.25
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    elif align == "both":
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    run = p.add_run(text)
    set_run_font(run, name=name, size=size, bold=bold, color=color)
    return p


def shade_cell(cell, hex_color: str):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_pr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}" w:val="clear"/>'))


def set_cell_text(cell, text, *, bold=False, size=10, align="center", name="宋体", color=None):
    cell.text = ""
    p = cell.paragraphs[0]
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "left":
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = p.add_run(text)
    set_run_font(run, name=name, size=size, bold=bold, color=color)
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER


def set_header_row(row_cells, headers, fill="1F4E79"):
    for i, h in enumerate(headers):
        set_cell_text(row_cells[i], h, bold=True, size=9, color=(255, 255, 255))
        shade_cell(row_cells[i], fill)


def set_col_widths(table, widths_cm):
    for row in table.rows:
        for i, w in enumerate(widths_cm):
            row.cells[i].width = Cm(w)


def money(n: int) -> str:
    return f"{n:,}"


def build():
    assert PHASE1 + PHASE3_A == SCHEME_A_TOTAL
    assert PHASE1 + PHASE2 + PHASE3_B == SCHEME_B_TOTAL

    doc = Document()
    for s in doc.sections:
        s.top_margin = Cm(1.8)
        s.bottom_margin = Cm(1.8)
        s.left_margin = Cm(1.8)
        s.right_margin = Cm(1.8)

    add_para(doc, "项目报价单", size=22, bold=True, align="center", space_after=4, name="黑体")
    add_para(
        doc,
        "物业收费管理系统（定制交付 · 双方案）",
        size=14,
        bold=True,
        align="center",
        space_after=12,
        name="黑体",
        color=(0x33, 0x33, 0x33),
    )

    # 封面信息
    meta = doc.add_table(rows=4, cols=4)
    meta.style = "Table Grid"
    meta.alignment = WD_TABLE_ALIGNMENT.CENTER
    meta_rows = [
        ("报价单编号", "PMS-QT-2026-001", "报价日期", date.today().strftime("%Y年%m月%d日")),
        ("供　方", "易凯", "需　方", "株洲卓信物业管理有限责任公司"),
        ("项目名称", "物业收费管理系统定制交付与实施", "", ""),
        ("报价有效期", "自出具之日起 15 日内有效", "币　　种", "人民币（元）"),
    ]
    for r, row in enumerate(meta_rows):
        for c, val in enumerate(row):
            set_cell_text(meta.cell(r, c), val, bold=(c % 2 == 0), size=10)
            if c % 2 == 0 and val:
                shade_cell(meta.cell(r, c), "F2F3F5")
    meta.cell(2, 1).merge(meta.cell(2, 3))
    set_cell_text(meta.cell(2, 1), "物业收费管理系统定制交付与实施", size=10, align="left")
    set_col_widths(meta, [3.0, 5.6, 3.0, 5.0])

    add_para(doc, "")

    # 一、项目说明
    add_para(doc, "一、项目说明", size=13, bold=True, space_before=2, space_after=6, name="黑体")
    add_para(
        doc,
        "本报价针对需方物业收费业务数字化需求，提供可独立部署的物业收费管理系统定制交付，"
        "覆盖多项目管理、客户档案、交房缴费、物业费续费、其他收费、收款单据、统计报表、"
        "权限管理及业主端能力。提供两个可选方案：方案一不含业主端在线支付（线下/窗口收费）；"
        "方案二在方案一基础上增加业主端微信支付对接。付款按三期推进："
        "一期交付不含支付的可收费系统 → 二期开通业主端支付（仅方案二）→ 三期稳定运行验收。",
        size=10.5,
        align="both",
        space_after=8,
    )

    # 二、方案对比
    add_para(doc, "二、方案对比（请勾选其一）", size=13, bold=True, space_before=2, space_after=6, name="黑体")
    cmp_t = doc.add_table(rows=6, cols=3)
    cmp_t.style = "Table Grid"
    set_header_row(cmp_t.rows[0].cells, ["对比项", "方案一：不含业主端在线支付", "方案二：含业主端支付系统"])
    cmp_rows = [
        (
            "首年费用合计",
            f"¥{money(SCHEME_A_TOTAL)}",
            f"¥{money(SCHEME_B_TOTAL)}",
        ),
        (
            "能力范围",
            "管理端全功能 + 业主端查询/欠费展示；收费以窗口/线下为主",
            "方案一全部能力 + 业主端在线缴费（微信支付）及基础对账",
        ),
        (
            "支付通道",
            "不含商户对接；后续如需可按增项升级为方案二",
            f"含微信商户正式对接（本方案已含 ¥{money(PAYMENT_MODULE)}）",
        ),
        (
            "推荐场景",
            "先上线把收费台账跑通，支付后续再开",
            "上线即支持业主手机自助缴费",
        ),
        (
            "勾选确认",
            "□ 选用方案一",
            "□ 选用方案二",
        ),
    ]
    for r, row in enumerate(cmp_rows, start=1):
        for c, v in enumerate(row):
            set_cell_text(
                cmp_t.cell(r, c),
                v,
                size=9,
                align="center" if c == 0 or r in (1, 5) else "left",
                bold=(c == 0 or r == 1),
            )
        if r == 1:
            shade_cell(cmp_t.cell(r, 1), "FFF2CC")
            shade_cell(cmp_t.cell(r, 2), "E8F0FE")
    set_col_widths(cmp_t, [2.8, 6.6, 6.8])

    add_para(
        doc,
        f"大写金额：方案一 人民币壹万零肆佰元整；方案二 人民币壹万肆仟肆佰元整"
        f"（= 方案一 ¥{money(SCHEME_A_TOTAL)} + 业主端支付 ¥{money(PAYMENT_MODULE)}）。",
        size=9,
        space_before=4,
        space_after=8,
        color=(0x66, 0x66, 0x66),
    )

    # 三、方案一明细
    add_para(
        doc,
        f"三、方案一费用明细（不含业主端在线支付 · 合计 ¥{money(SCHEME_A_TOTAL)}）",
        size=13,
        bold=True,
        space_before=2,
        space_after=6,
        name="黑体",
    )

    items_a = [
        (
            "一、软件交付",
            "1.1",
            "系统软件许可与版本交付",
            "物业收费管理系统使用权；含管理端、业主端基础能力（查询/欠费）、多项目扩展；交付可运行版本及部署说明；不含在线支付",
            "1",
            "套",
            5000,
            5000,
        ),
        (
            "一、软件交付",
            "1.2",
            "本地业务规则配置",
            "费用参数、房屋性质计费、空置优惠策略、交房/押金等本地口径配置与联调确认",
            "1",
            "项",
            800,
            800,
        ),
        (
            "一、软件交付",
            "1.3",
            "单据与打印样式配置",
            "收款单双联打印、金额大写、备注口径等按需方习惯调整（标准范围内）",
            "1",
            "项",
            200,
            200,
        ),
        (
            "二、实施服务",
            "2.1",
            "环境部署与上线准备",
            "服务器/主机部署、访问地址配置、基础安全建议、备份方式说明",
            "1",
            "项",
            400,
            400,
        ),
        (
            "二、实施服务",
            "2.2",
            "组织权限与账号初始化",
            "公司/项目/角色权限初始化，管理员与收费员账号开通指导",
            "1",
            "项",
            200,
            200,
        ),
        (
            "二、实施服务",
            "2.3",
            "期初客户档案导入协助",
            "提供 Excel 模板；协助导入房号、业主、面积、物业费起始日期、已缴月数、房屋状态等",
            "1",
            "项",
            800,
            800,
        ),
        (
            "二、实施服务",
            "2.4",
            "期初交房与押金数据导入",
            "协助导入交房时间、装修押金余额等期初字段，并完成导入校验与问题清单反馈",
            "1",
            "项",
            400,
            400,
        ),
        (
            "二、实施服务",
            "2.5",
            "操作培训（远程）",
            "面向管理员/收费员远程培训 1～2 次，含核心流程演示与答疑",
            "1",
            "项",
            400,
            400,
        ),
        (
            "二、实施服务",
            "2.6",
            "试运行辅导",
            "上线后约 2～4 周远程辅导，协助首批缴费、统计核对与流程问题处理",
            "1",
            "项",
            200,
            200,
        ),
        (
            "三、运维服务",
            "3.1",
            "首年运维服务费",
            "自稳定运行验收之日起 12 个月：远程答疑、缺陷修复、参数类小调整（合计约不超过 5 人天）；不含新模块开发",
            "1",
            "年",
            2000,
            2000,
        ),
    ]
    assert sum(x[-1] for x in items_a) == SCHEME_A_TOTAL

    def add_detail_table(items, total, total_cn):
        table = doc.add_table(rows=1 + len(items) + 2, cols=8)
        table.style = "Table Grid"
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_header_row(
            table.rows[0].cells,
            ["类别", "序号", "费用项目", "服务内容说明", "数量", "单位", "单价(元)", "金额(元)"],
        )
        for r, it in enumerate(items, start=1):
            vals = [it[0], it[1], it[2], it[3], it[4], it[5], f"{it[6]:,}", f"{it[7]:,}"]
            aligns = ["center", "center", "left", "left", "center", "center", "right", "right"]
            for c, (v, a) in enumerate(zip(vals, aligns)):
                set_cell_text(table.cell(r, c), v, size=8.5, align=a, bold=(c == 0))
            if r % 2 == 0:
                for c in range(8):
                    shade_cell(table.cell(r, c), "F7F9FC")

        sub_software = sum(x[-1] for x in items if x[0].startswith("一"))
        sub_impl = sum(x[-1] for x in items if x[0].startswith("二"))
        sub_svc = sum(x[-1] for x in items if x[0].startswith("三"))
        sub_pay = sum(x[-1] for x in items if x[0].startswith("四"))

        sr = len(items) + 1
        table.cell(sr, 0).merge(table.cell(sr, 6))
        parts = [
            f"软件交付 ¥{sub_software:,}",
            f"实施服务 ¥{sub_impl:,}",
            f"运维服务 ¥{sub_svc:,}",
        ]
        if sub_pay:
            parts.append(f"支付对接 ¥{sub_pay:,}")
        set_cell_text(
            table.cell(sr, 0),
            "分类小计：" + "　｜　".join(parts),
            bold=True,
            size=8.5,
            align="right",
        )
        set_cell_text(table.cell(sr, 7), "—", size=9, align="center")
        shade_cell(table.cell(sr, 0), "E8F0FE")
        shade_cell(table.cell(sr, 7), "E8F0FE")

        tr = len(items) + 2
        table.cell(tr, 0).merge(table.cell(tr, 6))
        set_cell_text(
            table.cell(tr, 0),
            f"本方案合计（大写：{total_cn}）",
            bold=True,
            size=10,
            align="right",
        )
        set_cell_text(table.cell(tr, 7), f"{total:,}", bold=True, size=11, align="right")
        shade_cell(table.cell(tr, 0), "FFF2CC")
        shade_cell(table.cell(tr, 7), "FFF2CC")
        set_col_widths(table, [2.0, 1.0, 2.8, 6.0, 0.9, 0.9, 1.5, 1.5])
        return table

    add_detail_table(items_a, SCHEME_A_TOTAL, "人民币壹万零肆佰元整")

    # 四、方案二明细
    add_para(
        doc,
        f"四、方案二费用明细（含业主端支付系统 · 合计 ¥{money(SCHEME_B_TOTAL)}）",
        size=13,
        bold=True,
        space_before=10,
        space_after=4,
        name="黑体",
    )
    add_para(
        doc,
        f"方案二 = 方案一全部内容 + 下列支付模块（¥{money(PAYMENT_MODULE)}）。"
        "通道手续费由微信支付等机构按费率另行向商户收取，不含在本报价内。",
        size=9.5,
        space_after=6,
        color=(0x66, 0x66, 0x66),
    )

    items_b = list(items_a) + [
        (
            "四、支付对接",
            "4.1",
            "业主端微信支付系统对接",
            "微信商户号对接、业主端在线缴费、支付结果回调入账、基础对账与联调；需方提供已开通的商户资质与必要资料",
            "1",
            "项",
            PAYMENT_MODULE,
            PAYMENT_MODULE,
        ),
    ]
    assert sum(x[-1] for x in items_b) == SCHEME_B_TOTAL
    add_detail_table(items_b, SCHEME_B_TOTAL, "人民币壹万肆仟肆佰元整")

    # 五、三期付款
    add_para(doc, "五、付款方式（三期）", size=13, bold=True, space_before=10, space_after=4, name="黑体")
    add_para(
        doc,
        "无论选用哪个方案，均按「一期不含支付交付 → 二期含支付开通（方案一跳过）→ 三期稳定运行」推进。"
        "一期验收标准：管理端可正常办理交房/续费/其他收费并出单，业主端可查询（不含在线支付）。"
        "二期验收标准（仅方案二）：业主端可完成微信支付并成功入账。"
        "三期验收标准：试运行约 2～4 周业务稳定、双方书面确认稳定运行后支付尾款；首年运维自此起算 12 个月。",
        size=9.5,
        align="both",
        space_after=6,
    )

    pay = doc.add_table(rows=5, cols=4)
    pay.style = "Table Grid"
    set_header_row(pay.rows[0].cells, ["期次", "阶段说明", "方案一金额", "方案二金额"])
    pay_rows = [
        (
            "一期",
            "不含支付：系统部署完成，窗口/线下可收费上线\n（合同签订后启动；本阶段款于「可收费上线」后 3 个工作日内支付）",
            f"¥{money(PHASE1)}",
            f"¥{money(PHASE1)}",
        ),
        (
            "二期",
            "含支付：业主端微信支付开通并可用\n（仅方案二；开通可用后 3 个工作日内支付）",
            "—（本方案不含）",
            f"¥{money(PHASE2)}",
        ),
        (
            "三期",
            "稳定运行：试运行约 2～4 周并书面验收\n（尾款；支付后起算首年运维 12 个月）",
            f"¥{money(PHASE3_A)}",
            f"¥{money(PHASE3_B)}",
        ),
        (
            "合计",
            "首年费用合计",
            f"¥{money(SCHEME_A_TOTAL)}",
            f"¥{money(SCHEME_B_TOTAL)}",
        ),
    ]
    for r, row in enumerate(pay_rows, start=1):
        for c, v in enumerate(row):
            set_cell_text(
                pay.cell(r, c),
                v,
                size=9,
                align="center" if c != 1 else "left",
                bold=(r == 4 or c == 0),
            )
        if r == 4:
            for c in range(4):
                shade_cell(pay.cell(r, c), "FFF2CC")
    set_col_widths(pay, [1.4, 8.2, 3.2, 3.2])

    add_para(
        doc,
        "说明：若先签方案一，后续升级业主端支付，按二期金额 ¥4,000（或届时书面增项报价）另计，"
        "不重复收取方案一已付部分。次年运维服务费按年提前支付；其他增项按双方确认的书面报价支付。",
        size=9,
        space_before=4,
        space_after=8,
        color=(0x66, 0x66, 0x66),
    )

    # 六、后续增项
    add_para(doc, "六、后续年度及增项标准", size=13, bold=True, space_before=2, space_after=6, name="黑体")
    follow = doc.add_table(rows=5, cols=3)
    follow.style = "Table Grid"
    set_header_row(follow.rows[0].cells, ["项目", "收费标准", "说明"], fill="1F4E79")
    follow_rows = [
        ("次年及以后运维服务费", "¥2,000 / 年", "远程支持、缺陷修复、功能小改（约每年合计不超过 5 人天）；不含新模块"),
        (
            "方案一升级为含支付",
            "¥4,000 / 次",
            "与方案二「4.1 业主端支付」同口径；通道费率由支付机构收取",
        ),
        ("上门服务", "¥800 / 天 + 差旅实报", "培训或驻场；优先远程服务"),
        (
            "数据库升级（如迁 PostgreSQL）",
            "¥2,000～3,000 / 次",
            "户数或并发明显增长时可选（如小区数超过约 30 个）；业务功能无需重做",
        ),
    ]
    for r, row in enumerate(follow_rows, start=1):
        set_cell_text(follow.cell(r, 0), row[0], size=9, align="left")
        set_cell_text(follow.cell(r, 1), row[1], size=9, align="center", bold=True)
        set_cell_text(follow.cell(r, 2), row[2], size=9, align="left")
    set_col_widths(follow, [4.2, 3.6, 8.4])

    # 七、范围
    add_para(doc, "七、服务范围界定", size=13, bold=True, space_before=10, space_after=6, name="黑体")
    add_para(doc, "（一）费用包含", size=11, bold=True, space_after=3)
    for t in [
        "方案对应范围内的软件交付与部署；",
        "按需方确认的业务规则完成系统配置；",
        "期初 Excel 导入协助与校验指导（客户档案、交房时间、押金余额等）；",
        "组织权限初始化、远程操作培训及试运行辅导；",
        "稳定运行验收后 12 个月运维服务（明细 3.1）；",
        "方案二另含业主端微信支付对接与基础对账联调。",
    ]:
        add_para(doc, "• " + t, size=10.5, space_after=2)

    add_para(doc, "（二）费用不包含", size=11, bold=True, space_before=6, space_after=3)
    for t in [
        "新模块/新系统开发（报修、巡检、仓储等另计）；",
        "智能门禁、道闸、水电表等硬件及对接；",
        "税务发票深度对接、银行专线等第三方改造；",
        "大批量纸质台账人工录入代做；",
        "云服务器、域名、短信、支付通道手续费等第三方费用（需方可自购，或由供方代购实报实销）；",
        "方案一不含业主端在线支付及相关商户对接。",
    ]:
        add_para(doc, "• " + t, size=10.5, space_after=2)

    # 八、容量
    add_para(doc, "八、系统容量说明（供参考）", size=13, bold=True, space_before=8, space_after=6, name="黑体")
    add_para(
        doc,
        "本系统支持一个物业公司管理多个小区/项目。当前部署形态适合县城物业常见规模"
        "（约十余个小区、数千户量级）。如后续户数或并发显著增长，可将数据库升级为 PostgreSQL，"
        "业务功能无需推倒重做，升级费用按第六节标准另行计取。",
        size=10.5,
        align="both",
        space_after=8,
    )

    # 九、其他
    add_para(doc, "九、其他约定", size=13, bold=True, space_before=2, space_after=6, name="黑体")
    for i, t in enumerate(
        [
            "本报价为不含税价格；如需开具发票，税费另行协商或按实际税负计取。",
            "需求范围以双方确认的功能清单、所选方案及验收标准为准；超出范围按第六节增项标准执行。",
            "供方对交付软件提供使用权；源码是否交付及知识产权归属以正式合同约定为准。",
            "本报价单为商务要约基础文件，最终权利义务以双方签署的正式合同为准。",
        ],
        start=1,
    ):
        add_para(doc, f"{i}. {t}", size=10.5, space_after=3, align="both")

    # 签章
    add_para(doc, "")
    add_para(doc, "十、确认签章", size=13, bold=True, space_after=6, name="黑体")
    add_para(doc, "已选方案：□ 方案一（¥10,400）　　□ 方案二（¥14,400）", size=10.5, space_after=8)

    sign = doc.add_table(rows=3, cols=2)
    sign.style = "Table Grid"
    set_cell_text(sign.cell(0, 0), "供方确认", bold=True, size=10)
    set_cell_text(sign.cell(0, 1), "需方确认", bold=True, size=10)
    shade_cell(sign.cell(0, 0), "F2F3F5")
    shade_cell(sign.cell(0, 1), "F2F3F5")
    set_cell_text(
        sign.cell(1, 0),
        "授权代表签字：______________\n\n日期：______年____月____日\n\n（盖章）",
        size=10,
        align="left",
    )
    set_cell_text(
        sign.cell(1, 1),
        "授权代表签字：______________\n\n日期：______年____月____日\n\n（盖章）",
        size=10,
        align="left",
    )
    sign.cell(1, 0).merge(sign.cell(2, 0))
    sign.cell(1, 1).merge(sign.cell(2, 1))
    set_col_widths(sign, [8.3, 8.3])

    add_para(
        doc,
        "（本报价单一式两份，供需双方各执一份，具同等效力。）",
        size=9,
        align="center",
        space_before=10,
        color=(0x88, 0x88, 0x88),
    )

    doc.save(OUT_PATH)
    print(OUT_PATH)


if __name__ == "__main__":
    build()
