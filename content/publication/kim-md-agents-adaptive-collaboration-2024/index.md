---
title: 'MDAgents: An Adaptive Collaboration of LLMs for Medical Decision-Making'
authors:
- Yubin Kim
- Chanwoo Park
- Hyewon Jeong
- Yik Siu Chan
- Xuhai Xu
- Daniel McDuff
- Hyeonhoon Lee
- Marzyeh Ghassemi
- Cynthia Breazeal
- Hae Won Park
date: '2024-12-01'
publishDate: '2026-05-17T03:19:46.626161Z'
publication_types:
- paper-conference
publication: '*Advances in Neural Information Processing Systems*'
publication_short: '*NeurIPS*'
abstract: Foundation models are becoming valuable tools in medicine. Yet despite their promise,
  the best way to leverage Large Language Models (LLMs) in complex medical tasks remains an
  open question. We introduce a novel multi-agent framework, named Medical Decision-making
  Agents (MDAgents) that helps to address this gap by automatically assigning a collaboration
  structure to a team of LLMs. The assigned solo or group collaboration structure is tailored
  to the medical task at hand, a simple emulation inspired by the way real-world medical decision-making
  processes are adapted to tasks of different complexities. We evaluate our framework and
  baseline methods using state-of-the-art LLMs across a suite of real-world medical knowledge
  and clinical diagnosis benchmarks, including a comparison ofLLMs’ medical complexity classification
  against human physicians. MDAgents achieved the best performance in seven out of ten benchmarks
  on tasks requiring an understanding of medical knowledge and multi-modal reasoning, showing
  a significant improvement of up to 4.2% (p < 0.05) compared to previous methods' best performances.
  Ablation studies reveal that MDAgents effectively determines medical complexity to optimize
  for efficiency and accuracy across diverse medical tasks. Notably, the combination of moderator
  review and external medical knowledge in group collaboration resulted in an average accuracy
  improvement of 11.8%. Our code can be found at https://github.com/mitmedialab/MDAgents.
links:
- name: URL
  url: https://proceedings.neurips.cc/paper_files/paper/2024/hash/90d1fc07f46e31387978b88e7e057a31-Abstract-Conference.html
- name: Code
  url: https://github.com/mitmedialab/MDAgents
aliases:
- /publication/kim-adaptive-2024/
directions:
  - personal-health-agents
  - clinician-ai-collaboration
selected: true
---
