# -*- coding: utf-8 -*-
"""基于最新报价单（PMS-QT-2026-002）方案二生成正式合同。"""
from __future__ import annotations

import os

from docx import Document
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(OUT_DIR, "物业收费管理系统-软件开发与实施合同-方案二.docx")

QUOTE_NO = "PMS-QT-2026-002"
QUOTE_DATE = "2026年12月17日"
CONTRACT_NO = "PMS-HT-2026-002"
PARTY_A = "株洲卓信物业管理有限责任公司"
PARTY_B = "易凯"
TOTAL = 13800
PHASE1 = 7200
PHASE2 = 3000
PHASE3 = 3600


def set_run_font(run, name="宋体", size=12, bold=False, color=None):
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
    text="",
    *,
    size=12,
    bold=False,
    align="left",
    space_after=6,
    space_before=0,
    name="宋体",
    first_line=False,
    color=None,
):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.space_before = Pt(space_before)
    p.paragraph_format.line_spacing = 1.35
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.MULTIPLE
    if first_line:
        p.paragraph_format.first_line_indent = Cm(0.74)
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    elif align == "both":
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    if text:
        run = p.add_run(text)
        set_run_font(run, name=name, size=size, bold=bold, color=color)
    return p


def add_heading_cn(doc, text):
    return add_para(doc, text, size=14, bold=True, space_before=12, space_after=8, name="黑体")


def add_clause(doc, text):
    return add_para(doc, text, size=12, align="both", first_line=True, space_after=6)


def shade_cell(cell, hex_color: str):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_pr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}" w:val="clear"/>'))


def set_cell_text(cell, text, *, bold=False, size=10, align="center", name="宋体", color=None):
    cell.text = ""
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.space_before = Pt(0)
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


def prevent_row_split(row):
    tr = row._tr
    tr_pr = tr.get_or_add_trPr()
    tr_pr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))


ITEMS = [
    ("一、软件交付", "1.1", "系统软件许可与版本交付", "物业收费管理系统使用权；含管理端、业主端基础能力（查询/欠费）、多项目扩展；交付可运行版本及部署说明；本项不含在线支付，在线支付见 4.1", "1", "套", "5,000"),
    ("一、软件交付", "1.2", "本地业务规则配置", "费用参数、房屋性质计费、空置优惠策略、交房/押金等本地口径配置与联调确认", "1", "项", "800"),
    ("一、软件交付", "1.3", "单据与打印样式配置", "收款单双联打印、金额大写、备注口径等按甲方习惯调整（标准范围内）", "1", "项", "200"),
    ("二、实施服务", "2.1", "环境部署与上线准备（内网PC）", "在甲方自购主机上完成运行环境安装、进程守护与开机自启、访问地址与备份说明；含路由器端口映射（或等效方案）联调指导；主机硬件由甲方自购", "1", "项", "400"),
    ("二、实施服务", "2.2", "组织权限与账号初始化", "公司/项目/角色权限初始化，管理员与收费员账号开通指导", "1", "项", "200"),
    ("二、实施服务", "2.3", "期初客户档案导入协助", "提供 Excel 模板；协助导入房号、业主、面积、物业费起始日期、已缴月数、房屋状态等", "1", "项", "800"),
    ("二、实施服务", "2.4", "期初交房与押金数据导入", "协助导入交房时间、装修押金余额等期初字段，并完成导入校验与问题清单反馈", "1", "项", "400"),
    ("二、实施服务", "2.5", "操作培训（远程）", "面向管理员/收费员远程培训 1～2 次，含核心流程演示与答疑", "1", "项", "400"),
    ("二、实施服务", "2.6", "试运行辅导", "上线后约 2～4 周远程辅导，协助首批缴费、统计核对与流程问题处理", "1", "项", "200"),
    ("二、实施服务", "2.7", "域名注册（首年）与 HTTPS 站点配置", "代办/协助注册业务域名（首年注册费已含）；配置 HTTPS；管理端与业主端以 https://域名 对外服务；缴费二维码指向正式域名。次年续费另计", "1", "项", "400"),
    ("三、运维服务", "3.1", "首年运维服务费", "自稳定运行验收之日起 12 个月：远程答疑、缺陷修复、参数类小调整（合计约不超过 5 人天）；不含新模块开发", "1", "年", "2,000"),
    ("四、支付对接", "4.1", "业主端微信支付系统对接", "微信商户号对接、业主端在线缴费、支付结果回调入账、基础对账与联调；甲方提供已开通的商户资质与必要资料", "1", "项", "3,000"),
]


def build():
    assert PHASE1 + PHASE2 + PHASE3 == TOTAL

    doc = Document()
    for s in doc.sections:
        s.page_width = Cm(21.0)
        s.page_height = Cm(29.7)
        s.top_margin = Cm(2.2)
        s.bottom_margin = Cm(2.2)
        s.left_margin = Cm(2.4)
        s.right_margin = Cm(2.4)
        s.header_distance = Cm(1.2)
        s.footer_distance = Cm(1.2)
        header = s.header.paragraphs[0]
        header.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        hr = header.add_run(f"合同编号：{CONTRACT_NO}")
        set_run_font(hr, size=9, color=(0x66, 0x66, 0x66))
        footer = s.footer.paragraphs[0]
        footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
        fr = footer.add_run("物业收费管理系统软件开发与实施合同（方案二）")
        set_run_font(fr, size=9, color=(0x66, 0x66, 0x66))

    add_para(doc, "软件开发与实施合同", size=22, bold=True, align="center", space_after=4, name="黑体")
    add_para(
        doc,
        "物业收费管理系统定制交付（方案二：含业主端微信支付）",
        size=13,
        bold=True,
        align="center",
        space_after=14,
        name="黑体",
        color=(0x33, 0x33, 0x33),
    )

    meta = doc.add_table(rows=6, cols=4)
    meta.style = "Table Grid"
    meta.alignment = WD_TABLE_ALIGNMENT.CENTER
    meta_rows = [
        ("合同编号", CONTRACT_NO, "签订地点", "湖南省株洲市"),
        ("甲方（需方）", PARTY_A, "乙方（供方）", PARTY_B),
        ("依据报价", QUOTE_NO, "报价日期", QUOTE_DATE),
        ("选定方案", "方案二（含业主端支付）", "合同总额", "人民币 13,800 元"),
        ("可选增项", "未勾选（不含移动端专项适配、不含 AI 问数）", "部署方式", "内网自购 PC + 端口映射 + 域名 HTTPS"),
        ("签订日期", "______年____月____日", "币种", "人民币（元）"),
    ]
    for r, row in enumerate(meta_rows):
        for c, val in enumerate(row):
            set_cell_text(meta.cell(r, c), val, bold=(c % 2 == 0), size=10, align="center" if c % 2 == 0 else "left")
            if c % 2 == 0:
                shade_cell(meta.cell(r, c), "F2F3F5")
    set_col_widths(meta, [3.2, 5.4, 3.2, 5.0])

    add_para(doc, "")
    add_clause(
        doc,
        f"甲方：{PARTY_A}（以下简称“甲方”）",
    )
    add_para(doc, "统一社会信用代码：____________________　　住所：____________________", size=12, space_after=2)
    add_para(doc, "法定代表人 / 授权代表：____________________　　联系电话：____________________", size=12, space_after=8)
    add_clause(doc, f"乙方：{PARTY_B}（以下简称“乙方”）")
    add_para(doc, "身份证号码：____________________　　住所：____________________", size=12, space_after=2)
    add_para(doc, "联系电话：____________________　　收款账户：____________________", size=12, space_after=8)

    add_clause(
        doc,
        f"鉴于甲方拟建设物业收费业务管理系统，乙方具备相应软件交付与实施能力；双方已就《物业收费管理系统项目报价单》（编号 {QUOTE_NO}，出具日期 {QUOTE_DATE}）进行确认，甲方选定方案二。根据《中华人民共和国民法典》及相关法律法规，双方本着平等自愿、诚实信用原则，订立本合同，以资共同遵守。",
    )

    add_heading_cn(doc, "第一条  定义与合同文件")
    add_clause(doc, "1.1  “系统”指本合同约定交付的物业收费管理系统，包括管理端、业主端及方案二范围内的微信支付对接能力。")
    add_clause(doc, "1.2  “一期可收费上线”指系统完成内网 PC 部署与域名 HTTPS 配置，甲方可通过管理端开展窗口/线下收费，业主端可查询欠费。")
    add_clause(doc, "1.3  “二期支付开通可用”指业主端微信支付可完成下单、支付成功回调入账，并完成基础对账联调。")
    add_clause(doc, "1.4  “稳定运行验收”指一期、二期能力交付后，经约 2～4 周试运行，双方按本合同附件二签署书面验收。")
    add_clause(
        doc,
        "1.5  下列文件均为本合同组成部分，解释顺序为：本合同正文；附件；双方书面补充协议。报价单与本合同不一致的，以本合同为准。",
    )
    add_clause(doc, "1.6  本合同附件包括：附件一《方案二费用明细》；附件二《验收标准》；附件三《甲方配合事项》。")

    add_heading_cn(doc, "第二条  项目内容与交付范围")
    add_clause(
        doc,
        "2.1  乙方按方案二向甲方交付可独立部署的物业收费管理系统，覆盖多项目管理、客户档案、交房缴费、物业费续费、其他收费、收款单据、统计报表、权限管理及业主端能力，并完成业主端微信支付对接。",
    )
    add_clause(doc, "2.2  具体交付与实施内容以附件一所列 1.1 至 4.1 项为准，包括软件许可、本地业务规则与单据配置、内网部署、权限初始化、期初数据导入协助、远程培训、试运行辅导、首年域名与 HTTPS、首年运维及微信支付对接。")
    add_clause(
        doc,
        "2.3  部署方式为：甲方自购 PC/迷你主机放置于公司内网，乙方完成环境部署与端口映射联调；并完成域名注册（首年）与 HTTPS 配置，便于微信扫码访问。主机硬件由甲方自购，不计入本合同价款。",
    )
    add_clause(
        doc,
        "2.4  下列内容不属于本合同范围，除非双方另签书面增项：报价单第六节可选增项（管理端移动端体验适配、AI 智能问数模块）；新模块/新系统开发（如报修、巡检、仓储等）；智能门禁、道闸、水电表等硬件及对接；大批量纸质台账人工代录；云服务器及带宽租赁。",
    )
    add_clause(doc, "2.5  需求范围以双方确认的功能清单、方案二及验收标准为准。超出范围的，按本合同第十一条及报价单后续标准另行书面确认后实施。")

    add_heading_cn(doc, "第三条  合同价款")
    add_clause(
        doc,
        "3.1  本合同方案二首年费用合计为人民币壹万叁仟捌佰元整（¥13,800.00），对应报价单方案二合计金额。该价款不含甲方自购主机硬件费用，不含第六节可选增项。",
    )
    add_clause(doc, "3.2  上述价款为不含税价格。如甲方要求开具发票，税费由双方另行协商或按实际税负计取。")
    add_clause(
        doc,
        "3.3  下列费用不包含在本合同价款内，由甲方自行承担或按实结算：微信支付等通道手续费；次年及以后域名续费（约 ¥60～100/年，按注册商实价）；商用 SSL 证书费（如不使用免费证书）；运营商固定公网 IP、企业专线等第三方费用；甲方自购 PC、UPS、显示器等硬件。",
    )

    add_heading_cn(doc, "第四条  付款方式")
    add_clause(doc, "4.1  甲方按三期向乙方支付合同价款，支付节点与报价单一致：")

    pay = doc.add_table(rows=5, cols=4)
    pay.style = "Table Grid"
    pay.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_header_row(pay.rows[0].cells, ["期次", "支付条件", "金额（元）", "支付时限"])
    pay_rows = [
        ("一期", "不含支付：内网 PC 部署与域名 HTTPS 完成，窗口/线下可收费上线", "7,200", "可收费上线后 3 个工作日内"),
        ("二期", "业主端微信支付开通并可用", "3,000", "开通可用后 3 个工作日内"),
        ("三期", "试运行约 2～4 周并完成书面稳定运行验收（尾款）", "3,600", "验收通过后 3 个工作日内"),
        ("合计", "方案二首年基础费用（不含主机硬件、不含可选增项）", "13,800", "—"),
    ]
    for i, row in enumerate(pay_rows, start=1):
        for c, val in enumerate(row):
            set_cell_text(pay.cell(i, c), val, size=9, align="center" if c != 1 else "left", bold=(i == 4 or c == 0))
        prevent_row_split(pay.rows[i])
        if i == 4:
            for c in range(4):
                shade_cell(pay.cell(i, c), "E8F0FE")
    set_col_widths(pay, [2.0, 7.6, 2.6, 4.6])
    add_para(doc, "")

    add_clause(doc, "4.2  甲方应将款项支付至乙方书面指定账户。乙方账户变更的，应至少提前 3 个工作日书面通知甲方。")
    add_clause(doc, "4.3  三期款项支付后，起算首年运维服务期 12 个月，与报价单付款安排一致。")
    add_clause(doc, "4.4  甲方逾期付款超过 10 个工作日的，乙方有权暂停后续实施、支付开通或运维服务，由此造成的延期不视为乙方违约。")

    add_heading_cn(doc, "第五条  实施安排与双方义务")
    add_clause(doc, "5.1  乙方应按附件一完成开发配置、部署联调、培训辅导及支付对接，并以远程方式为主提供服务。如需上门，按报价单后续标准另行计取差旅。")
    add_clause(doc, "5.2  甲方应按附件三及时提供主机、网络、路由配置条件、业务口径、期初 Excel 数据及微信支付商户资料，并指定项目对接人。")
    add_clause(doc, "5.3  因甲方资料迟延、主机/网络不具备条件、商户号未开通或第三方平台审核等原因导致工期顺延的，实施期限相应顺延，乙方不承担逾期责任。")
    add_clause(doc, "5.4  内网主机应保持通电联网。因断电、断网、路由器改密、运营商回收端口等导致系统不可用的，乙方按运维约定远程协助恢复；硬件损坏更换由甲方负责。")
    add_clause(doc, "5.5  微信支付回调需外网 HTTPS 可达，甲方应保证端口映射、域名解析持续有效。")

    add_heading_cn(doc, "第六条  验收")
    add_clause(doc, "6.1  各期达到约定条件后，乙方通知甲方验收。甲方应在收到通知后 5 个工作日内组织验收；逾期未提出书面异议的，视为该期验收通过，但不免除乙方对隐蔽缺陷的修复责任。")
    add_clause(doc, "6.2  验收标准见附件二。验收不合格的，甲方应书面列明问题，乙方在合理期限内修复后重新验收。")
    add_clause(doc, "6.3  系统已实际用于甲方收费且甲方未在使用后 5 个工作日内书面提出重大异议的，相应阶段视为已投入使用。")

    add_heading_cn(doc, "第七条  运维服务")
    add_clause(
        doc,
        "7.1  首年运维服务期自稳定运行书面验收通过且三期款项支付之日起计算，为期 12 个月。服务内容为远程答疑、缺陷修复及参数类小调整，合计约不超过 5 人天，不含新模块开发。",
    )
    add_clause(doc, "7.2  次年及以后运维服务费为人民币 2,000 元/年，按年预付，内容为远程支持、缺陷修复及功能小改（约每年不超过 5 人天），不含新模块。甲方未续费的，乙方可停止运维支持，甲方仍可继续使用已交付系统。")
    add_clause(doc, "7.3  运维期内，对系统本身缺陷，乙方应及时修复。因甲方操作不当、自行修改、第三方软件/硬件故障、网络或微信平台原因导致的问题，乙方可协助排查，由此产生的额外工作量可另行协商。")

    add_heading_cn(doc, "第八条  知识产权与数据")
    add_clause(doc, "8.1  系统软件（含乙方原有及为本项目形成的通用模块、文档模板）的著作权及相关知识产权归乙方所有。本合同价款对应的是软件使用权及约定实施、运维服务，不含源码交付。")
    add_clause(doc, "8.2  甲方获得在其经营管理的物业项目范围内、为本合同目的使用系统的非独占、不可转让许可。未经乙方书面同意，甲方不得复制、反向工程、出租、出售系统或向第三方提供商业化服务。")
    add_clause(doc, "8.3  甲方业务数据（含客户档案、缴费、票据、统计等）归甲方所有。乙方仅为履行本合同而处理上述数据，不得用于本合同以外目的。")
    add_clause(doc, "8.4  如双方后续书面约定交付源码或转让知识产权，应另行签署补充协议并明确费用。")

    add_heading_cn(doc, "第九条  保密与个人信息保护")
    add_clause(doc, "9.1  双方对在履约中知悉的对方商业秘密、系统资料、客户档案及业主个人信息负有保密义务，除法律法规要求或对方书面同意外，不得向第三方披露。")
    add_clause(doc, "9.2  甲方应保证其向系统录入或导入的业主信息来源合法，并依法履行告知、授权等义务。乙方应按合理安全措施保护其接触到的数据。")
    add_clause(doc, "9.3  保密义务在本合同终止后继续有效 3 年；涉及个人信息的，按法律规定执行。")

    add_heading_cn(doc, "第十条  陈述与保证")
    add_clause(doc, "10.1  乙方保证其有权签署并履行本合同，交付系统在方案二范围内可按约定使用，不故意侵犯第三方合法权益。")
    add_clause(doc, "10.2  甲方保证其提供的业务规则、导入数据、商户资质真实合法，并有权将相关系统部署于其控制的主机与网络环境。")
    add_clause(doc, "10.3  系统按现状交付，乙方不保证与甲方全部历史手工口径在未经配置确认前完全一致；已确认的本地口径以联调结果为准。")

    add_heading_cn(doc, "第十一条  变更与增项")
    add_clause(doc, "11.1  任何超出方案二及附件一范围的需求，应以书面增项单确认范围、工期与费用后方可实施。")
    add_clause(doc, "11.2  后续标准按报价单第九节执行，可作为增项协商依据：次年运维 ¥2,000/年；方案一升级支付 ¥3,000/次（本合同已含支付，不适用）；移动端适配 ¥2,000/次；AI 问数模块 ¥2,500/次（DeepSeek API 费用另计）；域名续费约 ¥60～100/年；更换主机或迁移重装 ¥400～800/次；上门服务 ¥800/天加差旅；数据库升级 ¥2,000～3,000/次；改上云面议。")
    add_clause(doc, "11.3  增项付款除双方另有约定外，按“开工 50%、验收 50%”执行。")

    add_heading_cn(doc, "第十二条  违约责任")
    add_clause(doc, "12.1  乙方无正当理由逾期完成一期可收费上线或二期支付开通超过 15 个工作日的，每逾期一日按该期应付金额的万分之三向甲方支付违约金；逾期超过 30 个工作日的，甲方有权就未完成部分解除合同，乙方退还该未完成部分对应已收但未提供服务的款项。")
    add_clause(doc, "12.2  甲方逾期付款的，每逾期一日按逾期金额的万分之三向乙方支付违约金。")
    add_clause(doc, "12.3  任何一方违反保密、知识产权或数据条款，应赔偿因此给对方造成的直接损失。")
    add_clause(doc, "12.4  除故意或重大过失外，任何一方对间接损失、预期利益损失不承担责任。乙方就本合同承担的累计赔偿上限不超过甲方已支付的合同价款。")

    add_heading_cn(doc, "第十三条  不可抗力")
    add_clause(doc, "13.1  因自然灾害、战争、疫情、政府行为、基础电信或微信支付平台重大故障等不能预见、不能避免且不能克服的客观情况，致使不能履行合同的，受影响一方应及时通知对方，并在合理期限内提供证明。根据影响程度部分或全部免除责任，但迟延履行后发生不可抗力的除外。")

    add_heading_cn(doc, "第十四条  合同期限、变更与解除")
    add_clause(doc, "14.1  本合同自双方法定代表人/授权代表签字并盖章（乙方为自然人的，签字并按指印或签字）之日起生效，至首年运维期满且双方权利义务履行完毕之日终止。系统使用许可在甲方未严重违约的前提下持续有效。")
    add_clause(doc, "14.2  合同变更、补充须采用书面形式。")
    add_clause(doc, "14.3  一方严重违约且在收到书面催告后 15 日内仍未纠正的，守约方有权书面解除合同，并要求违约方承担相应责任。")
    add_clause(doc, "14.4  合同解除后，甲方应停止将系统用于超出已获许可的用途；乙方应向甲方导出其业务数据（在甲方提出请求且环境可访问的前提下）。已完成并验收部分对应的价款不予退还。")

    add_heading_cn(doc, "第十五条  争议解决")
    add_clause(doc, "15.1  本合同适用中华人民共和国法律。")
    add_clause(doc, "15.2  因本合同引起的争议，双方应先协商解决；协商不成的，任何一方均可向合同签订地有管辖权的人民法院提起诉讼。")

    add_heading_cn(doc, "第十六条  其他")
    add_clause(doc, "16.1  本合同一式贰份，甲乙双方各执壹份，具有同等法律效力。")
    add_clause(doc, "16.2  双方确认的往来函件、电子邮件、微信等书面或电子形式的确认，可作为履行与验收的依据，但合同变更仍须按第 14.2 条办理。")
    add_clause(doc, "16.3  本合同未尽事宜，双方可签署补充协议；补充协议与本合同具有同等效力。")
    add_clause(doc, "16.4  本合同附件与正文冲突时，以正文为准；正文未约定的，以附件及双方确认的方案二报价内容为准。")

    add_para(doc, "（以下无正文，为签署页）", align="center", space_before=12, space_after=12)

    sign = doc.add_table(rows=2, cols=2)
    sign.style = "Table Grid"
    sign.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_cell_text(sign.cell(0, 0), "甲方（盖章）：株洲卓信物业管理有限责任公司", bold=True, size=11, align="left")
    set_cell_text(sign.cell(0, 1), "乙方（签字）：易凯", bold=True, size=11, align="left")
    left = (
        "法定代表人 / 授权代表（签字）：______________\n\n"
        "日期：______年____月____日\n\n"
        "（盖章）"
    )
    right = (
        "签字：______________________________\n\n"
        "日期：______年____月____日\n\n"
        "（按指印）"
    )
    set_cell_text(sign.cell(1, 0), left, size=11, align="left")
    set_cell_text(sign.cell(1, 1), right, size=11, align="left")
    set_col_widths(sign, [8.4, 8.4])
    sign.rows[1].height = Cm(4.8)

    # 附件一
    doc.add_page_break()
    add_para(doc, "附件一", size=12, bold=True, align="center", name="黑体", space_after=4)
    add_para(doc, "方案二费用明细（含业主端支付系统 · 合计 ¥13,800）", size=14, bold=True, align="center", name="黑体", space_after=8)
    add_para(
        doc,
        f"本附件依据报价单 {QUOTE_NO} 方案二编制。方案二 = 方案一全部内容 + 业主端微信支付对接（¥3,000）。",
        size=10.5,
        align="both",
        space_after=8,
    )

    table = doc.add_table(rows=1 + len(ITEMS) + 2, cols=7)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_header_row(table.rows[0].cells, ["类别", "序号", "费用项目", "服务内容说明", "数量", "单位", "金额(元)"])
    for i, item in enumerate(ITEMS, start=1):
        vals = item
        aligns = ["center", "center", "left", "left", "center", "center", "right"]
        for c, val in enumerate(vals):
            set_cell_text(table.cell(i, c), val, size=8, align=aligns[c])
        prevent_row_split(table.rows[i])
    last = 1 + len(ITEMS)
    table.cell(last, 0).merge(table.cell(last, 6))
    set_cell_text(
        table.cell(last, 0),
        "分类小计：软件交付 ¥6,000　｜　实施服务 ¥2,800　｜　运维服务 ¥2,000　｜　支付对接 ¥3,000",
        size=9,
        align="left",
        bold=True,
    )
    shade_cell(table.cell(last, 0), "F2F3F5")
    table.cell(last + 1, 0).merge(table.cell(last + 1, 5))
    set_cell_text(table.cell(last + 1, 0), "本方案合计（大写：人民币壹万叁仟捌佰元整）", size=10, align="left", bold=True)
    set_cell_text(table.cell(last + 1, 6), "13,800", size=10, align="right", bold=True)
    shade_cell(table.cell(last + 1, 0), "E8F0FE")
    shade_cell(table.cell(last + 1, 6), "E8F0FE")
    set_col_widths(table, [2.2, 1.2, 3.2, 6.0, 1.1, 1.1, 1.8])

    add_para(
        doc,
        "说明：通道手续费由微信支付等机构按费率另行向商户收取，不含在本报价内。微信支付回调需外网 HTTPS 可达，与内网端口映射及域名 HTTPS 配合完成。",
        size=10,
        space_before=8,
        space_after=6,
        color=(0x55, 0x55, 0x55),
    )

    # 附件二
    doc.add_page_break()
    add_para(doc, "附件二", size=12, bold=True, align="center", name="黑体", space_after=4)
    add_para(doc, "验收标准", size=14, bold=True, align="center", name="黑体", space_after=10)

    add_para(doc, "一、一期验收（可收费上线）", size=12, bold=True, name="黑体", space_after=6)
    for t in [
        "1. 系统已部署于甲方指定内网主机，可通过约定地址访问管理端；已完成域名（首年）与 HTTPS 配置的，可通过 https://域名 访问。",
        "2. 管理员可登录；组织、项目、角色权限可按初始化结果使用；收费员账号可按授权开展业务。",
        "3. 客户档案可查询、维护；期初导入的房号、业主、面积、物业费起始、已缴月数、房屋状态等可核对（以甲方提供且校验通过的数据为准）。",
        "4. 交房缴费、物业费续费、其他收费可完成开单；收款单可按约定样式打印。",
        "5. 基础统计报表可按项目查询收费与欠费情况。",
        "6. 业主端可完成身份核验（按已实现方式），查询欠费信息。",
        "7. 乙方已提供部署说明、备份方式说明，并完成约定远程培训。",
    ]:
        add_para(doc, t, size=11, align="both", space_after=4)

    add_para(doc, "二、二期验收（支付开通可用）", size=12, bold=True, name="黑体", space_before=8, space_after=6)
    for t in [
        "1. 在甲方已提供合法有效微信商户资质、且公网 HTTPS 回调可达的前提下，业主端可发起微信支付。",
        "2. 支付成功后，系统可接收回调并完成入账，管理端可查询对应收款记录。",
        "3. 完成基础对账联调：支付结果与系统入账可核对。",
        "4. 因商户号审核、费率签约、域名备案/解析、端口映射未完成等甲方或第三方原因导致暂无法验收的，不视为乙方二期交付失败。",
    ]:
        add_para(doc, t, size=11, align="both", space_after=4)

    add_para(doc, "三、三期验收（稳定运行）", size=12, bold=True, name="黑体", space_before=8, space_after=6)
    for t in [
        "1. 一期、二期验收通过后，系统试运行约 2～4 周。",
        "2. 试运行期间，方案二范围内核心收费流程可连续使用；出现的系统缺陷乙方已修复，或已给出双方认可的处理计划。",
        "3. 双方签署书面验收意见后，三期验收完成。",
    ]:
        add_para(doc, t, size=11, align="both", space_after=4)

    add_para(doc, "甲方验收意见：□ 通过　　□ 不通过（问题说明附后）", size=12, space_before=12)
    add_para(doc, "甲方代表签字：______________　　日期：______年____月____日", size=12, space_before=6)
    add_para(doc, "乙方代表签字：______________　　日期：______年____月____日", size=12, space_before=4)

    # 附件三
    doc.add_page_break()
    add_para(doc, "附件三", size=12, bold=True, align="center", name="黑体", space_after=4)
    add_para(doc, "甲方配合事项", size=14, bold=True, align="center", name="黑体", space_after=10)
    for t in [
        "1. 自购并提供用于部署的 PC/迷你主机，建议 8G 内存及以上、SSD 固态硬盘，并保持通电联网。",
        "2. 提供可登录配置的路由器及宽带网络，配合完成端口映射或等效外网访问方案。",
        "3. 配合域名注册（首年由乙方代办/协助）及解析、HTTPS 配置；如需备案，甲方提供主体资料并配合办理。",
        "4. 指定项目对接人，及时确认费用参数、房屋性质计费、空置优惠、交房/押金、单据打印等本地业务口径。",
        "5. 按乙方提供的 Excel 模板准备期初客户档案、交房与押金等数据，并对导入结果进行核对确认。",
        "6. 安排管理员、收费员参加远程培训，并在试运行期间及时反馈问题。",
        "7. 方案二支付对接前，提供已开通的微信商户号及对接所需资料，完成支付授权与必要配置；通道手续费由甲方与支付机构结算。",
        "8. 妥善保管管理员账号、服务器及路由器口令；因甲方保管不善造成的损失由甲方自行承担。",
        "9. 本合同不含主机硬件购置费。次年域名续费、云资源、短信、固定公网 IP 等第三方费用由甲方承担。",
    ]:
        add_para(doc, t, size=11, align="both", space_after=5)

    add_para(
        doc,
        "甲方确认已阅读并同意本附件配合事项。",
        size=12,
        space_before=10,
    )
    add_para(doc, "甲方代表签字：______________　　日期：______年____月____日", size=12, space_before=8)

    doc.save(OUT_PATH)
    print(OUT_PATH)


if __name__ == "__main__":
    build()
