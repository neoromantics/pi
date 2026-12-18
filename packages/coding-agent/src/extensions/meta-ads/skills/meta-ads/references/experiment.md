# Design the next experiment

Start with the decision the client will make if the result is positive, harmful or inconclusive. Recover missing economics from `references/brief.md` only if they affect feasibility.

**Hypothesis.** Link a documented observation to a mechanism, one deliberate change and a predicted effect. State what would count against the mechanism. Use `references/creative.md` for a messaging or execution test.

**Comparison.** Define the eligible population, current control, treatment, assignment unit and what stays constant. Prefer randomized, non-overlapping assignment when available. Comparing two ad variants answers a different question from measuring incremental lift against a holdout. Label observational alternatives and the confounding they leave.

**Feasibility.** Specify one primary metric with denominator, baseline, smallest worthwhile improvement and a harm guardrail. Estimate mature observations per arm from eligible volume, allocation, spend cap and outcome lag. Compare with a justified sample requirement for the design. State assumptions. Expected conversions alone do not establish power. If underpowered, narrow the question or defer. Never assume extra spend.

**Review.** Agree on budget cap, runtime, maturity date, stopping conditions and a decision rule before launch. Separate safety stops from efficacy decisions. Include what to do if delivery or measurement fails. State which thresholds still need client confirmation.

Leave a proposal for operator approval before committing live spend. With task authorization, you may prepare a draft or paused test setup (such as draft campaigns, ad sets, ads or experiment drafts) in Ads Manager or via API/MCP for review. Never publish, activate or launch a live test or commit budget without explicit operator confirmation. Preserve the planned comparison and rule in the conversation for `references/results.md`.
