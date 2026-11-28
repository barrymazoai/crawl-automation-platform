# KAN-301 法国、意大利：按以前踩过的坑走一遍（样本调研）

2026-11-27。用户要求：法国、意大利是没做过的渠道，先把以前爬取踩过的坑重新走一遍；再看法文、意大利文标签和当地法规下的成分怎么读。

纯调研：没改代码，没建渠道，没入队，没碰服务器上的 worker 和队列。

## 0. 结论

1. **页面能抓，但法国的页面字段几乎都要改解析器。**
   - amazon.fr 只有法文页面（`?language=en_GB` 这次还是 HTTP 500）。价格、送货地、图库能读，但下面几项现在的解析器都读不出：
     - 排名：页面上 9/9 都有，读出 0。
     - 销量徽标：页面上 8/9 有，读出 0。
     - 有货/没货：写的是「En stock」。
     - 品牌行：「Visiter la boutique X」「Marque : X」，原样进了品牌字段。
   - 意大利加 `language=en_GB` 是英文页，和德国、西班牙一样：价格、品牌、销量徽标 9/9 能读。
2. **标签图在现有规则下几乎选不中。** 用德国、西班牙现有的选图关键词：
   - 法国 9 个商品只有 1 个选中了标签图，意大利 9 个只有 2 个。不改的话约 85% 会进「没找到标签图」（`CHANNEL.LABEL_NO_SOURCE`）的 Review。这也是以前各国最大的 Review 原因：印度 567、德国 100、英国 63、西班牙 49。
   - 加上法文、意大利文的表头词以后，18 个都能选中。
3. **标签要新做法文、意大利文两种格式，照西班牙的做法。**
   - 法国表头：「Ingrédients actifs (pour 1 comprimé) | % VNR」「Informations nutritionnelles | DJR* 3 gélules | AR**」「Composition pour 1 gomme / jour | Actif | Teneur」。
   - 意大利表头：「Contenuti medi | per dose giornaliera (2 flaconcini) | VNR*%」「Una (1) capsula contiene」「Quantità per unità di assunzione | %VNR*」。
   - 有 4 个当地特有的坑，见 §3.3：
     - 法国的「% DJM」列不是营养参考值。
     - 有剂量列不写表头的。
     - 益生菌单位「mld UFC」。
     - 植物提取物写「radice, estratto 12:1, titolato 5% withanolidi」。
4. **和已抓的商品基本不重合。** 24 个样本 ASIN 里只有 1 个（Equilibra）在我们的 `amazon-es` 里有。本土品牌在法、意多半是自己的 ASIN，配方不能复用，要各自读标签、各自翻译。
5. **ScraperAPI 对 amazon.fr 不稳。** KAN-301 至今的法国请求 75 次里 20 次返回 500，不扣 credits；意大利 59 次里 1 次。
6. **花费**：这次 105 credits（24 个商品页，其中 21 个成功），KAN-301 累计 1,594，上限 2,000。

## 1. 方法

- **商品页**：法、意各挑 12 个商品，主要是本土品牌，加 2 个泛欧卖家，每个品牌取畅销榜或品牌页最靠前的 1 个。
  - 法国：Granions、Arkopharma、Forté Pharma、Nutergia、Novoma、Nutrimuscle、Juvamine、Vitavea、Alvityl、Nutripure、Vit4ever、Belle & Bio。
  - 意大利：Enervit、Equilibra、ESI、LongLife、Yovis、Lactoflorene、Polase、WeightWorld、Vegavero、NET、Yamamoto、Salus (Floradix)。
- **抓法**：ScraperAPI `country_code=fr/it`。意大利带 `language=en_GB`，和德国、西班牙生产配置一样；法国不带。每页逐字节存进 R2 `research/kan301/{fr,it}/pdp-*`，回读核对 SHA-256。
- **解析**：用 Server 一 生产发布（c9aa5e0a）里的 `parseAmazonProduct` 原样读这些页面，站点设置借用 `amazon-es`、只换域名。看每个字段读出了什么、在哪报错。脚本在 `~/kan301-local-brands/probe/parse.ts`，没有改发布目录。
- **图库**：解析出的 125 张图库原图（2560 px），直接从 m.media-amazon.com 下载，再一张一张送生产用的 Windows OCR（`192.168.68.74:8081/ocr`）。
  - 用爬虫现有的选图规则（`keywordPolicyFor`，德、西、英三套）和候选的法、意关键词各筛一遍。
  - 看了 6 张标签原图：Alvityl、Novoma、Granions、Lactoflorene、LongLife、WeightWorld。
- **法规**：只查官方和行业公开资料（链接在文末）。

## 2. 以前踩过的坑，逐项对照

| # | 坑（以前在哪踩过） | 法国 | 意大利 | 要做什么 |
|---|---|---|---|---|
| 1 | 送货地不在本国（澳洲落到南非；英国起加了 `AMAZON.DELIVERY_ABROAD`） | 9/9 页面「Livraison à 75001 Paris」 | 11/12「Delivering to Milan 20121」；**1/12「Deliver to Germany」**（Enervit），11-10 探测也是 3/8 落到德国 | 意大利会有少量 `DELIVERY_ABROAD` Review。要不要允许重新请求一次，需要你定（英国计划里提过这个例外，还没批） |
| 2 | 页面语言（德国、西班牙靠 `?language=en_GB` 拿英文页；11-13 法国 500） | 这次 en_GB 还是 500，页面 `lang="fr-fr"`，**只能读法文页** | en_GB 正常，`lang="en-gb"` | 法国要让解析器认法文，见 #5–#8 |
| 3 | 搜索部门、翻页丢筛选（英国 `hpc`/`drugstore`，`BRAND_SCAN.PAGINATION`） | `i=hpc`，维生素类目 node 212045031，第 2 页链接保留 `k`、`i`、`p_123` | `i=hpc`，node 4327246031，第 2 页同样正常 | 配置照填。品牌入口要带 `k=品牌名`（KAN-301 抽样时发现：不带的话法国少算很多） |
| 4 | 品牌筛选丢失（美国品牌 ID 在德国 3/4 失效） | 当地品牌的 ID 来自当地站点，抽样 10/10 都保住 | 10/10 | 无 |
| 5 | 价格（印度单价陷阱，德国整数小数分开） | 9/9 读到（「4,69 €」→ 4.69） | 9/9 读到 | 无 |
| 6 | 有货/没货的写法 | 「En stock」「Il ne reste plus que 3 exemplaire(s) en stock.」读成「不知道」；没货的「Actuellement indisponible」也不认 | 英文「In stock」，能读 | 法国加法文写法。没货的反正没价格，按你的决定不收 |
| 7 | 品牌行 | 「Visiter la boutique JUVAMINE」「Marque : Nutergia」**原样进了品牌字段** | 「Salus」「Equilibra」正常 | 法国加法文写法 |
| 8 | Best Sellers Rank（KAN-226 销量估算靠它） | 9/9 页面写「Classement des meilleures ventes d'Amazon : 1 661 en Hygiène et Santé」，读出 0（法文，千位是空格） | 能解析的 9 页里，4 页在表格里，能读；1 页（Polase）只在页面内嵌 JSON（`salesRanks`）里，读出空；4 页页面上就没有排名 | 法国加法文写法。意大利多数没问题，JSON 后备是小事，先查其他站有没有同样情况 |
| 9 | 销量徽标 | 8/9 写「900 achetés au cours de la semaine dernière」「800 achetés」，读出 0 | 9/9「1K+ bought in past month」能读 | 法国加法文写法 |
| 10 | Date First Available | 0/9 | 0/12 | 和英国、德国一样没有，可选字段，空着 |
| 11 | 页面不完整、跳走（印度 29 个 `AMAZON.PRODUCT_UNVERIFIED`） | Forté Pharma 跳回 amazon.fr 首页（`sa-final-url`） | ESI 返回 320 KB 的半截页，没有商品区 | 现有处理会进 Review 或记成跳走，不用改；全量时会有少量 |
| 12 | ScraperAPI 500（西班牙第一个商品就是） | KAN-301 至今 20/75 次 500，不扣 credits | 1/59，另有 1 次超时 | 法国的 `SCRAPERAPI.PROVIDER_FAILURE` 会明显多，按现行规则不自动重试，进 Review 再统一重排 |
| 13 | 同一 ASIN 复用别国配方（西班牙计划的「欧洲配方组」） | 0/9 | 1/9（Equilibra 在西班牙有） | 法、意都要自己读标签 |
| 14 | 页面文字里的成分表 | 0/9 | 4/9 有亚马逊翻成英文的「Ingredients:」段，但都不完整 | 都走读图 |
| 15 | 没找到标签图（各国最大的 Review） | 现有规则 1/9 选中 | 2/9 | 必须加法、意选图词，见 §3.3 |

## 3. 标签：法规和实际版式

### 3.1 法规（都是欧盟框架下的本国规定）

| | 法国 | 意大利 |
|---|---|---|
| 依据 | 欧盟 2002/46/EC；法国 Décret n° 2006-352（第 9、10、12 条）；标签通则 INCO 1169/2011 | 欧盟 2002/46/EC；D.Lgs. 21 maggio 2004, n. 169；卫生部指南（Linee guida ministeriali） |
| 品名 | 必须写「Complément alimentaire」 | 必须写「Integratore alimentare」 |
| 成分和剂量 | 按推荐日剂量写营养素、物质的含量，维生素矿物质加 %VNR（Valeurs Nutritionnelles de Référence），也写作 AR（Apports de Référence） | 写「Tenori medi per dose giornaliera」（每日剂量的平均含量），加 %VNR（Valori Nutritivi di Riferimento） |
| 植物成分 | Arrêté du 24 juin 2014 的植物清单。标签要写植物学名、俗名，必要时写化学型，以及**使用部位** | DM 10 agosto 2018 的植物清单（含比、法、意三国合编的 BELFRIT 清单）。实际标签写学名、部位、提取比、标定含量 |
| 上市 | 向 DGCCRF 申报 | 标签向卫生部申报，标签上可以印注册号，例如「Registro Integratori Min. Salute n. 205009」 |
| 固定警示语 | 「Ne pas dépasser la dose journalière recommandée」「Tenir hors de portée des jeunes enfants」「Ne se substitue pas à une alimentation variée…」 | 「Non superare la dose giornaliera consigliata」「Tenere fuori dalla portata dei bambini…」「Gli integratori… non vanno intesi come sostituti di una dieta variata…」 |

法规定的都是「每日剂量」口径，和印度、欧洲其他国家一样，现有的配方结构能放下：份量、每列剂量、`dailyValue` 记成 `eu_nrv`。

### 3.2 实际版式（6 张原图）

| 商品 | 版式 | 要点 |
|---|---|---|
| Alvityl 镁（FR） | 「INGRÉDIENTS ACTIFS (POUR 1 COMPRIMÉ) \| % DJM* \| （无表头）300 mg \| % VNR**」，脚注「*Dose Journalière Maximale」「**Valeurs Nutritionnelles de Référence」 | **% DJM 是占法国最大日剂量的百分比，不是营养参考值**；剂量列没有表头 |
| Novoma 镁（FR） | 「Informations nutritionnelles \| DJR* 3 gélules \| AR**」，然后是「Ingrédients : …」「Conseils d'utilisation : Prendre 3 gélules par jour」 | DJR 是剂量列，AR 是百分比列；份量在「Conseils d'utilisation」 |
| Granions 褪黑素（FR） | 「COMPOSITION POUR 1 GOMME / JOUR」下面一张「ACTIF \| TENEUR」小表 | 份量写在表标题里 |
| Lactoflorene 益生菌（IT） | 「CONTENUTI MEDI \| per dose giornaliera (2 flaconcini) \| VNR*% per dose giornaliera」，表内有分组行「FERMENTI LATTICI / MINERALI / VITAMINE」，菌株「1 mld UFC**」，脚注「** Miliardi di Unità Formanti Colonia」 | 分组标题行不是成分；单位「mld UFC」= 十亿 CFU；小数用逗号（「40,0 %」） |
| LongLife 南非醉茄（IT） | 「Informazioni Prodotto: Dose Giornaliera: 1-2 Capsule … UNA (1) CAPSULA CONTIENE: KSM-66 Ashwagandha radice* (Withania somnifera L. Dunal.) estratto (12:1) secco idroalcolico titolato 5% (15 mg) withanolidi 300 mg」，还印了卫生部注册号 | 份量是区间（1–2 粒）；植物写学名、部位、提取比、标定含量，和印度阿育吠陀的「composition」写法相近 |
| WeightWorld 甘氨酸镁（IT 站） | 一张图 13 种语言，每段有国家代码（UK \| ES \| SE \| IT \| DE \| BE/FR …） | 有 UK 英文段，现有规则「有英文段抄英文段」直接适用。Yamamoto 也是 FR/UK 双语 |

### 3.3 标签上的坑和改法（照西班牙 `es-food-supplement/1` 的做法）

1. **选图词**（最要紧）：
   - 法国：Ingrédients、Composition、Informations nutritionnelles、Valeurs nutritionnelles、VNR、Teneur、Conseils d'utilisation、Pour 1/2/3（表标题）。
   - 意大利：Ingredienti、Contenuti medi、Tenori medi、per dose giornaliera、VNR、Informazioni nutrizionali、Modo d'uso、Modalità d'uso。
   - 不用「Complément alimentaire」「Integratore alimentare」：几乎每张营销图上都有，会把营销图也选进去，交给视觉模型白跑。
2. **列的规则**：
   - 剂量列：「Pour … / Par … / DJR / Teneur / Quantité par …」「per dose giornaliera / Contenuti medi / Tenori medi / Quantità per unità di assunzione」。
   - 百分比列：「%VNR / VNR*% / AR / %AR」，记成 `eu_nrv`。
   - **「% DJM」要单独认出来跳过，不能当营养参考值。**
3. **剂量列没有表头**（Alvityl）：和德国 WeightWorld 是同一个已知缺口。改这里要动印度、英、加、德、西共用的列对齐规则，要先做新旧回放；这次先不改，碰到就进 Review。
4. **表内分组行**（FERMENTI LATTICI / MINERALI / VITAMINE）：要当分组标题，不当成分。现有印度规则里有类似处理，回放时要专门看。
5. **单位**：「mld UFC」「Mrd UFC」「milliards UFC」= 十亿 CFU；小数逗号「2,8 mg」。
6. **植物提取物**：学名、部位、提取比、标定含量。可以照印度 composition 的写法，「titolato 5% (15 mg) withanolidi」作为子行。
7. **份量**：从表标题（「pour 1 comprimé」「una (1) capsula contiene」）或「Conseils d'utilisation」「Modo d'uso」「Dose giornaliera」读。区间「1-2 capsule」照抄原文，不自己选一个数。
8. **多语种贴纸**：有英文段抄英文段，否则抄法文（FR）或意大利文（IT）段。和德、西规则一致。
9. **翻译**：照抄法文、意大利文，再用现有 `LabelTranslation` 翻成英文推送。`LabelLanguage` 加 `fr`、`it`，翻译提示里加两国常见词（Ingrédients / Ingredienti、gélule / capsula、UFC 等）。
10. **不抽**：卫生部注册号、DGCCRF 申报号、警示语。和印度一样，第一期不抽许可证号。

## 4. B 段第 2 步要改的代码（照德国、西班牙，批准后再做）

| 改什么 | 在哪 | 内容 |
|---|---|---|
| 站点表 | `v3-contracts/src/amazon-marketplaces.ts` | `amazon-fr` / `amazon-it`（EUR），加进 `FOREIGN_AMAZON_CHANNELS`。Supply Smart 白名单已有 fr、it（见英国计划 §0），不用改 |
| 站点配置 | `channels/amazon/src/site.ts` | FR：node 212045031（饮食营养 212036031），`i=hpc`，`language: null`。IT：node 4327246031（饮食营养 4327117031），`i=hpc`，`language: "en_GB"`。都是 `€`、5 位邮编、2 页 50 个、按畅销排、2560 px |
| 法文页面 | `commerce*.ts`、`sales-rank.ts`、`product.ts`（品牌行） | 按站点认法文：有货/没货、「Visiter la boutique / Marque :」、「Classement des meilleures ventes」（千位空格）、「achetés au cours du mois / de la semaine dernière」。美、印、英、加、德、西的写法不动 |
| 排名后备（可选） | `sales-rank.ts` | 表格里没有排名时，读页面内嵌 JSON 的 `salesRanks`（意大利 1/9 只有这个）。先查美国和其他站最近的页面有没有同样情况，再决定要不要做 |
| 标签格式 | `v3-contracts/src/label-formats.ts` | `fr-food-supplement/1`、`it-food-supplement/1`（§3.3）。`amazon.fr` / `amazon.it` = `[US_FACTS, "in-nutritional-information/3", "<本国>/1"]`；`LabelLanguage` 加 `fr`、`it` |
| 迁移 | 新迁移 | 两个渠道加进各表 channel CHECK，`queue_control` 加两行，默认暂停 |
| 服务器配置 | Server 一、二 私有配置 | 照 `amazon-es` 加两个渠道（`countryCode: "fr" / "it"`），四处 `allowedOrigins` 加两个域名，文件保持 600 |
| 验证 | — | 回放已存的读图答案（美、印、英、加、德、西），新旧逐条比较；读图配置指纹按 `vision-fingerprint-config` 处理；每个渠道先跑 1 个商品，再 20 个，抽查 10 个对照原图 |

## 5. 需要你定

1. **意大利送货地落到德国**（约 1/12 到 3/8）：进 `DELIVERY_ABROAD` Review 不重试（现行），还是批准这种情况重新请求一次（像人机验证页那样，最多一次）？
2. **法国 ScraperAPI 500 比较多**（约 27%，不扣 credits）：先按现行规则进 Review、隔天重排；还是先问 ScraperAPI 有没有对 amazon.fr 更稳的参数？
3. **剂量列没表头**（Alvityl、德国 WeightWorld）：这次不改，进 Review；还是现在做新旧回放一起改？

## 6. 证据和花费

- 商品页：R2 `research/kan301/{fr,it}/pdp-*`，副本在 Server 一 `~/kan301-local-brands/raw/{fr,it}/`。
- 解析结果 `probe/parsed.json`，选图结果 `probe/screen.json`，图库原图和 OCR 在 `probe/img/`，都在 Server 一 `~/kan301-local-brands/` 下，没进 git。
- 这次 105 credits，KAN-301 累计 1,594 / 2,000。

法规资料：
- [DGCCRF 补充剂标签说明](https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques-et-les-faq/etiquetage-presentation-et-publicite-des-complements)
- [Décret n° 2006-352](https://www.legifrance.gouv.fr/jorf/id/JORFSCTA000000899421)
- [Arrêté du 24 juin 2014（植物清单）](https://faolex.fao.org/docs/pdf/fra151110.pdf)
- [D.Lgs. 169/2004](https://www.normattiva.it/eli/id/2004/07/15//004G0201/CONSOLIDATED)
- [意大利卫生部：补充剂与部级指南](https://www.salute.gov.it/new/it/tema/alimenti-fini-medici-speciali-ed-integratori/integratori-alimentari-e-linee-guida-ministeriali)
- [DM 10 agosto 2018 植物清单](https://unionalimentari.com/wp-content/uploads/2024/09/MINSALUTE-decreto-integratori-e-preparazioni-vegetali-COMPL.pdf)
