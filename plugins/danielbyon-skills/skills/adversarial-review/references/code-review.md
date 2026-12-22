# Code review

Assess each row for the change and its affected callers. Use the questions to choose a concrete check. Follow the project's supported inputs and constraints.

| Dimension | What to challenge | How to check |
| --- | --- | --- |
| Correctness | Bugs, regressions, boundary conditions and literal compliance that defeats intent | Trace a valid input through the caller, changed branch and observable result. Compare with the required behavior and the base. |
| Maintainability | Complexity, coupling, duplication and abstractions that invite mistakes | Walk through a likely change. Can two sources of the same rule drift, or are they derived together or intentionally different? |
| Architecture | Responsibility boundaries and dependency direction | Trace who owns each decision and who imports or calls whom. Check the disputed edge against the project's architecture decisions. |
| Style | Readability, misleading names, consistency and documented conventions | Cite the violated rule or demonstrate a plausible incorrect use. Check nearby usage and documentation before recommending a rename. |
| Performance | Algorithmic cost, repeated work and unnecessary allocations | Count work on the actual hot path at realistic sizes. Check bounds, indexing and caching before attributing a slowdown. |
| Reliability | Errors, interruptions, recovery and resource lifetimes | Stop after a partial effect. Trace cleanup, retry and the next read. Check whether a failure can leak a resource or leave inconsistent state. |
| Concurrency | Races, synchronization, cancellation and stale results | Order overlapping operations so the older one finishes last. Check the guard at the point of mutation and what cancellation actually prevents. |
| Security and privacy | Data exposure, authorization and trust assumptions within scope | Trace sensitive data and permissions across a supported boundary. Verify which principal is checked before the effect and what reaches logs or stores. |
| Compatibility | Breaking changes, migrations and supported platforms | Exercise an existing caller, old persisted value or supported platform against the new contract. Check defaults and migration ordering. |
| Testing | Missing cases, weak assertions and false positives | Compare fixture types, values and ordering with the supported input domain. Pick a plausible wrong implementation that fits the fixtures. Which assertion would fail? Does the test reach the behavior and distinguish the wrong result? |
