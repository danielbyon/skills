# Plan and specification review

Assess each row against the proposal and its governing requirements. Test claims with concrete sequences that the plan allows. Distinguish an unresolved decision that affects the outcome from harmless implementation latitude.

| Dimension | What to challenge | How to check |
| --- | --- | --- |
| Requirements | Missing, ambiguous or contradictory obligations | Choose one actor, input and state. Apply every relevant clause to it. Cite both clauses if they demand incompatible outcomes. |
| Architecture | Boundaries, ownership, dependencies and coupling | Follow a decision across components. Check who has the information and authority to enforce it and whether the dependency direction permits that. |
| Correctness | Invariants and logical consistency | Start from a valid state, apply allowed transitions and look for the first broken invariant. Try boundary values and alternate orderings. |
| Failure handling | Interruption, partial completion and recovery | Stop between durable effects. Walk through retry, resume or rollback. Test whether the safeguard itself can strand legitimate work. |
| Feasibility | Technical constraints and unsupported assumptions | Match each necessary capability to the available platform, permissions and resources. Identify a concrete step that cannot be performed. |
| Security and privacy | Applicable threat model, data handling and trust boundaries | Trace the actor, data and authorization through a permitted flow. Check where the plan depends on an untrusted assertion or discloses protected data. |
| Testability | Acceptance criteria and verification gaps | Compare a conforming outcome with a credible failure. Can an observer distinguish them using the planned evidence, including attempts when final state hides them? |
| Scope | Unnecessary complexity, over-engineering and missing deliverables | Map each deliverable to a goal and each goal to a deliverable. Show the cost of an unnecessary mechanism or the consequence of a missing step. |
| Compatibility | Existing contracts, migration and adoption | Walk through rollout with existing users, mixed versions or stored data. Check whether the change can reach those who must adopt it. |
