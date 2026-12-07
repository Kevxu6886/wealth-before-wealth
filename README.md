# Wealth Before Wealth（未富之富）

原名“以人生为中心的财务规划 / Life-Centered Financial Planning”。

> 退休是人生的一个阶段，而不是财务规划的唯一终点。
> Retirement is one stage of life, not the only finish line of a financial plan.

[中文](#中文) · [English](#english)

---

## 中文

这是一个面向刚进入职场年轻人（约 22–35 岁）的财务规划研究项目，是 Brian Xu 的个人独立研究项目（与纽约大学没有隶属关系）。网站包括：

- **项目展示**：理念、五个规划维度、六种规划方法、八条原则。
- **计算原型**：用一个虚构的 23 岁毕业生基准案例，按七个规划步骤组织：你的情况、你的目标、现状分析、可选方案、规划报告、行动清单、定期复查。

核心方针：**量化财务取舍，不替用户决定人生价值。**

### 计算原型能做什么

| 功能 | 回答的问题 |
|---|---|
| 正向规划 | 这个目标最早什么时候能实现？ |
| 反向规划 | 按目标月份，在全部计划下最多能负担多少钱？只看这一个目标又是多少？ |
| 多目标综合规划 | 安全底线填满后，几个目标按优先级分配每月结余，谁按时、谁推迟？ |
| 多情景比较 | 均衡、生活优先、家庭优先、发展优先、财富优先，各自的节奏如何？ |
| 决策影响分析 | 改动一个目标（时间、金额、优先级），其他目标怎么变？ |
| 参考标准检查 | 每月用车成本约占税后收入的多少？ |
| 可选方案 | 没按时的目标，推迟、降低金额、少花或设为必须，各自代价是什么？ |
| 资产负债表和指标 | 今天和 10 年后的净值、DTI、还款压力、储蓄率、流动性 |
| 规划报告与复查 | 可打印的汇总报告（正文加逐月账本附录）；保存计划，一年后对比实际 |

所有计算都在浏览器里完成，不上传任何数据。计算方法见 [docs/methodology.md](docs/methodology.md)。

### 本地运行

不需要安装任何依赖，直接用浏览器打开 `index.html` 即可。

运行计算引擎的测试（需要 Node.js 18 或以上）：

```bash
npm test
# 或
node --test tests/engine.test.js tests/cases.test.js
python3 tests/reference.py   # 独立参考模型（可选）
```

### 发布到 GitHub Pages

1. 在 GitHub 新建一个仓库（例如 `life-centered-planning`），把本文件夹的内容推送上去：
   ```bash
   git init
   git add .
   git commit -m "Initial site and planning prototype"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/life-centered-planning.git
   git push -u origin main
   ```
2. 在仓库的 **Settings → Pages** 里，Source 选择 **Deploy from a branch**，分支选 `main`，文件夹选 `/ (root)`，保存。
3. 一两分钟后，网站会出现在 `https://<你的用户名>.github.io/life-centered-planning/`。

### 目录结构

```
index.html          页面
css/style.css       样式
js/i18n.js          中英文文本
js/engine.js        计算引擎（纯函数，无依赖）
js/base-case.js     23 岁毕业生基准案例
js/app.js           页面交互
tests/              217 项自动测试：引擎测试、91 个案例（cases.json）、1,000 个随机计划、60 个反向预算计划（budget-cases.json）和 Python 参考模型
docs/methodology.md 计算方法与假设
docs/design.md      视觉设计原则
```

### 免责声明

本项目仅用于教育和研究，只计算现金、储蓄和债务，不推荐任何证券、金融产品或投资配置，不构成投资、税务或法律建议。

---

## English

A financial planning research project for people starting their careers (roughly ages 22–35), an independent personal research project by Brian Xu (not affiliated with New York University). The site has:

- **The project**: the idea, five planning dimensions, six planning methods, eight principles.
- **A working prototype**: a fictional 23-year-old graduate benchmark case (task 04 of the plan) that runs forward planning, reverse planning, multi-goal planning, scenario comparison and decision impact.

Guiding rule: **quantify the financial trade-offs, never decide your life's priorities for you.**

### What the prototype does

| Feature | Question it answers |
|---|---|
| Forward planning | What is the earliest month this goal can happen? |
| Reverse planning | How much can I afford by the target month, within my whole plan, and for this goal alone? |
| Multi-goal planning | Once the safety floor is full, monthly money goes to goals by priority. Which are on time, which wait? |
| Scenario comparison | Balanced, life first, family first, growth first, wealth first: how does each play out? |
| Decision impact | Change one goal (month, amount, priority). How do the others move? |
| Reference check | What share of take-home pay would monthly car costs take? |

Everything runs in the browser; nothing is uploaded. The method is in [docs/methodology.md](docs/methodology.md).

### Run locally

No dependencies. Open `index.html` in a browser.

Engine tests (Node.js 18+):

```bash
npm test
# or
node --test tests/engine.test.js tests/cases.test.js
python3 tests/reference.py   # independent reference model (optional)
```

### Publish on GitHub Pages

1. Create a repository (e.g. `life-centered-planning`) and push this folder (commands above).
2. In **Settings → Pages**, set Source to **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
3. The site appears at `https://<your-username>.github.io/life-centered-planning/` within a couple of minutes.

### Disclaimer

For education and research only. The project works with cash, savings and debt, recommends no securities, financial products or asset allocation, and is not investment, tax or legal advice.

## License

[MIT](LICENSE)
