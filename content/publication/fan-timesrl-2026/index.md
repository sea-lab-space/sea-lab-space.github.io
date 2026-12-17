---
title: 'TimeSRL: Generalizable Time-Series Behavioral Modeling via Semantic RL-Tuned
  LLMs — A Case Study in Mental Health'
authors:
- Yuang Fan
- Lilin Xu
- Millie Mengyuan Wu
- Jingping Nie
- Qingyu Chen
- Yuzhe Yang
- Zhuo Zhang
- Xin Liu
- Subigya Nepal
- Xiaofan Jiang
- Xuhai Xu
date: '2026-12-11'
publishDate: '2026-11-25T06:51:07.839770Z'
publication_types:
- article-journal
publication: '*Proceedings of the ACM on Interactive, Mobile, Wearable and Ubiquitous
  Technologies*'
publication_short: '*ACM IMWUT*'
doi: 10.1145/3857971
abstract: Longitudinal passive sensing enables continuous health prediction, yet models
  often fail under cross-dataset distribution shifts. Traditional ML overfits cohort-specific
  artifacts, while Large Language Models (LLMs) struggle to reason reliably over long,
  heterogeneous time-series. We introduce TimeSRL, a two-stage LLM framework that
  routes predictions through an explicit semantic bottleneck. The model first abstracts
  raw signals into high-level natural language, then predicts behavioral outcomes
  from these abstractions alone. This forces the model to reason over semantic concepts
  that we argue generalize better than raw numbers. We optimize this process end-to-end
  using Group Relative Policy Optimization (GRPO) with Reinforcement Learning from
  Verifiable Rewards (RLVR), learning outcome-aligned abstractions without gold intermediate
  annotations. Instantiated on survey-based mental-health symptom-score estimation
  from passive sensing, TimeSRL achieves state-of-the-art performance on a benchmark
  designed to stress-test cross-cohort generalization under a rigorous leave-one-dataset-out
  (LOSO) protocol, reducing in-domain MAE over non-LLM baselines by a modest 3.1–10.1%
  for anxiety and 3.2–9.6% for depression, and over direct-prompting LLM baselines
  by a larger 9.5–44.1% and 27.4–57.6%, respectively (all ps<0.05). TimeSRL significantly
  outperforms prior methods in cross-benchmark transfer across different sensing pipelines,
  rivaling its own within-domain performance without target-domain fine-tuning. These
  results suggest that RL-learned semantic abstractions are reusable within the studied
  task family, and that extending TimeSRL to other behavior-modeling domains is a
  promising direction for future work.
links:
- name: arXiv
  url: https://arxiv.org/abs/2605.21295
- name: URL
  url: https://doi.org/10.1145/3857971
url_project: https://sea-lab.space/timesrl/
directions:
  - human-centered-health-foundation-models
selected: true
highlight: human-centered-health-foundation-models
highlight_rank: 1
---
