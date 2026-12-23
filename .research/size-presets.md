# Platform size presets

Status: researched 2026-10-25, extended 2026-12-23; the sourced sizes are in `BOARD_SIZES`, the open items below are not.

## Question

`BOARD_SIZES` (the one list behind the New dialogs, the size panel and `--size`) lacked the sizes people make most: WeChat Channels (视频号) and WeChat Official Account (公众号) covers and images, both orientations. Which sizes do the mainstream platforms publish, and which belong in the table?

## How sure each number is

Most platforms do not publish pixel sizes on a page that a crawler can read (WeChat, Douyin, Kuaishou, Xiaohongshu, Bilibili and Weibo help centres sit behind logins or apps; Zhihu and YouTube help pages refused automated fetches). So the table below says where each number comes from. "Platform-quoted" means a secondary article that says it copies the platform's published figure; "aggregator" means several guides agree but none cites the platform.

| Platform | Use | px | Ratio | Source |
|---|---|---|---|---|
| WeChat Official Account | Headline cover | 900×383 | 2.35:1 | Platform-quoted (Canva CN, Sohu); same number everywhere |
| | Secondary / small cover | 200×200 | 1:1 | Same |
| | Content guide image | 900×500 | 9:5 | Canva CN only |
| WeChat Channels | Cover, landscape | 1080×608 | 16:9 | Digitaling: "视频号官方公布的尺寸比例"; Canva CN; Sohu |
| | Cover, portrait | 1080×1260 | 6:7 | Same |
| Douyin | Video cover, portrait | 1242×1660 | 3:4 | Sohu (the article labels it 9:16, the numbers are 3:4) |
| | Video cover, landscape | 1080×608 | 16:9 | Sohu (same pixels as the Channels landscape cover) |
| | Profile background | 1125×633 | | Sohu |
| Xiaohongshu | Note and video cover | 3:4, 1:1, 4:3 | | Canva CN, Digitaling: "官方推荐的尺寸" (ratios only; pixels are free) |
| Bilibili | Video cover | 1146×717 | 16:10 | Sohu; already in the table |
| Weibo | Profile cover | 980×300 | | Sohu |
| | Headline article cover | 980×560 | | Sohu |
| | Long picture | 800×2000 | | Sohu |
| Instagram | Square / portrait / landscape | 1080×1080 / 1080×1350 / 1080×566 | 1:1, 4:5, 1.91:1 | Buffer, SocialPilot agree; grid previews at 3:4 |
| | Story, Reels | 1080×1920 | 9:16 | Same |
| Facebook | Link / landscape post | 1200×630 | | SocialPilot |
| | Cover | 851×315 | | Same |
| | Event cover | 1920×1005 | | Same |
| LinkedIn | Profile cover | 1584×396 | 4:1 | SocialPilot |
| | Company cover | 1128×191 | | Same |
| | Link / shared image | 1200×627 | | Same |
| X | Header | 1500×500 | 3:1 | Already in the table |
| | Post image | 1600×900 | 16:9 | Already in the table |
| YouTube | Thumbnail | 1280×720 | 16:9 | Already in the table |
| | Channel art | 2560×1440 | | Already in the table |
| Pinterest | Pin | 1000×1500 | 2:3 | Already in the table |
| TikTok | Video, cover | 1080×1920 | 9:16 | Already covered by the Story size |

## Decisions

- **Only sourced numbers become presets.** A preset is a promise that a platform accepts the size, so a figure that only one blog states, or that contradicts itself, stays out.
- **Platforms get their own groups.** The old "Social and covers" group held 20 sizes. People look for a size by platform, so the list is split into WeChat, Chinese platforms and global platforms; sizes several platforms share (square, 4:5, 3:4, 9:16, 16:9, link preview) stay together in "Social".
- **One size, one preset.** The table keeps one preset per pixel size (the size picker maps a size back to its preset). Where two platforms share pixels, the preset's note names both (1080×608 is the Channels and the Douyin landscape cover).
- **Ids stay.** `wechat`, `tall`, `story`, … keep their ids and legacy motion format keys; only their group and wording change.
- **Landscape and portrait.** Each platform that publishes both gets both: Channels (1080×608 and 1080×1260), Douyin (1080×608 and 1242×1660), Instagram (1080×566, 1080×1350, 1080×1080), Xiaohongshu (4:3 `classic`, 3:4 `tall`, 1:1 `square`).

## Second round (2026-12-23): web check

Source levels: **官方 / official** = the platform's own help page (opened, or quoted by the search engine from it); **参考 / reference** = at least two independent guides agree and none cites the platform. A reference size says "reference size" in its note.

Added:

| id | Size | Level | Source |
|---|---|---|---|
| `fscover` Feishu doc cover | 2000×400 | Official | [Feishu help: 文档封面的图片要求](https://www.feishu.cn/hc/zh-CN/articles/990851076781) ("最佳尺寸 2000×400", keep text in the centre 580×240; the page body would not load for our fetcher, the figure is the search engine's quote of that page) |
| `dingnotice` DingTalk announcement cover | 640×320 | Official | [DingTalk: 公告封面设计](https://www.dingtalk.com/qidian/page-TQNVOoMd.html) ("建议 640×320"; a document cover has no published size) |
| `ecmain` Taobao / Tmall / JD main image | 800×800 | Reference | [Canva CN](https://www.canva.cn/learn/e-commerce-design-details-page-size/), [focalflow](https://focalflow.app/blog/taobao-main-image-size-guide/), [secaiyun](https://www.secaiyun.com/docs/ecommerce-main-image-size-spec-guide-2026-06-25.html), [framelab](https://framelab.cn/guides/ecommerce-main-image-size): 1:1, 800 is the zoom minimum, 1200 recommended |
| `shortsthumb` YouTube Shorts thumbnail | 2160×3840 | Official | [YouTube Help 72431](https://support.google.com/youtube/answer/72431): "3840×2160 for videos and 2160×3840 for Shorts" (the 3840×2160 one is the 4K `uhd` size) |

Corrected:

- `licompany` LinkedIn company banner 1128×191 → **1512×256** (official: [LinkedIn Help a563309](https://www.linkedin.com/help/linkedin/answer/a563309), "1512 (w) x 256 (h)" as both minimum and recommended; 1128×191 is the width the old page drew it at).
- `wxsub` WeChat secondary cover stays **200×200**. Guides split: 200×200 (most, "platform-quoted") and 500×500 (135editor, pictech, a Baidu Wenku table: "clearer"); 1:1 is the only point all share, and WeChat's editor now shows only the crop ratio. So it is a 1:1 reference size; its note says larger squares work.

Checked and already covered (no new preset, the note names the use):

- WeChat Moments cover: 1080×1080 (Canva CN, Baidu Wenku, 36kr agree; other pages say 1080×1920 expanded, 1280×1184, 1242×1242) → `square` (reference size).
- Kuaishou cover 1080×1920 / 1920×1080 (secaiyun, framelab, deertools agree) → `story`, `wide`.
- Xiaohongshu 1080×1440 / 1080×1080 / 1440×1080 (every guide, none official) → `tall`, `square`, `classic`.
- LinkedIn article cover 1920×1080 ([LinkedIn Help a521719](https://www.linkedin.com/help/linkedin/answer/a521719), official) → `wide`; Pinterest profile cover min 800×450, 16:9 ([Pinterest Help](https://help.pinterest.com/en/business/article/personalize-your-profile), official) → `wide`; Pinterest pin 2:3 → `pin`; Threads posts 1080×1350 / 1080×1080 (Sprout, Hootsuite) → `portrait`, `square`; TikTok 1080×1920 → `story`; Instagram grid 3:4 1080×1440 (Sprout) → `tall`.

Still left out:

- **Zhihu article cover**: older answers say 690×280, newer guides 1200×675 or 1200×677, one 800×600 — no two agree on one size and Zhihu publishes none.
- **Bilibili column header / dynamic images**: 640×360 and 640×188 appear in one tutorial and one old answer, a Baidu answer says 1200×628; no agreement. Video cover 1146×717 stays (several guides).
- **Taobao detail page** (750 wide) and JD detail page (750 / 790 / 990 by source): the width is stated, the height is free, so no board size. Taobao 3:4 main image (900×1200 in one older source): one source.
- **Facebook post 1440×1800, Threads 1440×1920, Instagram Reels cover 420×654, Pinterest 1000×2100 long pin**: each appears in one guide only.
- **Facebook Help pages** (cover, event) returned only a title to our fetcher, so Facebook and Instagram figures remain reference level.

## Left out in the first round, and why

- **Body images in a WeChat article.** The editor sets no fixed size (the reading column is about 677 px wide and uploads are shown at full width); guides say 1080 px wide. There is nothing to promise, so the 16:9 and 3:4 sizes already serve.
- **Channels video itself.** 9:16 (1080×1920, `story`) and 16:9 (`wide`); 3:4 (`tall`) is reported by creators but no source states it.
- **Kuaishou, Zhihu.** No size found in any reachable source; Zhihu's article cover is generally described as 16:9 (`wide`).
- **WeChat Moments cover**, **Bilibili portrait cover and column header**, **Douyin live cover (800×800)**. One source or contradictory ones.
- Avatars and logos: not design boards.

Re-check the unreachable official pages (WeChat Official Accounts help, Channels assistant, Douyin creator centre, Xiaohongshu creator centre, YouTube and Meta help) when someone can open them signed in.

## Added 2026-12-23: app stores, print, 4K

| Group | Preset | px | Source |
|---|---|---|---|
| app | `playicon` | 512×512 | Google Play Console help, "Add preview assets" (icon 512×512 PNG) |
| app | `playfeature` | 1024×500 | Same (feature graphic) |
| app | `iosshot` | 1320×2868 | Apple, App Store Connect "Screenshot specifications" (6.9-inch iPhone, portrait) |
| app | `ipadshot` | 2064×2752 | Same (13-inch iPad, portrait) |
| print | `a3`, `a5` | 1123×1587, 559×794 | ISO 216 (297×420, 148×210 mm) at CSS's 96 px per inch, as `a4` |
| print | `businesscard` | 336×192 | US 3.5×2 in at 96 px per inch |
| print | `poster` | 2304×3456 | 24×36 in at 96 px per inch |
| screen | `uhd` | 3840×2160 | ITU-R BT.2020 UHD-1 |

Print presets are CSS pixels; multiply by 3.125 for 300 dpi (the notes say so). The 1024×1024 App Store icon equals `square`, and the 3:4 Xiaohongshu cover equals `dycover`, so neither gets a second preset. Audit of the existing list: all device sizes match Chrome DevTools' device list, the ad sizes the IAB standard units, A4/Letter the 96 dpi paper sizes; no wrong or duplicate entry was found (the test enforces unique ids and sizes). The WeChat small cover stays 200×200 (the quoted figure); a 500×500 figure was not found in any source. Moments, Kuaishou and Zhihu are still unsourced.
