# SecondDraft — adjudication escrow with a revision round

A GenLayer Intelligent Contract for agent/freelance tasks where "done" is a
judgment call, not a hash check. A client escrows GEN against a plain-language
specification; if the delivery is disputed, GenLayer validators independently
fetch the deliverable page and an LLM judges it against the acceptance
criteria under consensus. A `PARTIAL` verdict does not split the money
immediately — the worker gets **one revision round** first, mirroring how
real freelance work actually resolves.

**Deployed on GenLayer Studionet (chain 61999):**
`0x9eF1c477e52f59E125a20f658FcA0B836D3eA733`
Explorer: https://explorer-studio.genlayer.com/address/0x9eF1c477e52f59E125a20f658FcA0B836D3eA733
Deploy tx: `0x2d0d99ea14f3e189da176f2e72e23eeb99ce1364d8251b541f2cb489aa1745a7`

## Lifecycle

```
OPEN --claim--> CLAIMED --submit--> DELIVERED --accept--> SETTLED (pay worker)
  |                 |                   |--dispute--> DISPUTED
  |                 |                   |--review timeout--> SETTLED
  |--claim timeout--> REFUNDED          DISPUTED --respond--> DISPUTED
  CLAIMED --work timeout--> REFUNDED    DISPUTED --adjudicate-->
                                          FULL    -> SETTLED  (pay worker)
                                          FAIL    -> REFUNDED (pay client)
                                          PARTIAL -> REVISION (round 1)
                                                     SPLIT 50/50 (round 2)
REVISION --submit--> DELIVERED (round 2, review/dispute again)
REVISION --revision timeout--> SPLIT 50/50
```

1. **Create + fund** — `create_task(title, spec, criteria, designated_worker,
   claim/work/review/response/revision windows)` is payable; the sent GEN is
   the escrow. `designated_worker` may be empty for an open task.
2. **Claim** — any worker (or only the designated one) claims before the
   claim deadline. The client cannot claim their own task.
3. **Deliver** — worker submits a deliverable URL + summary before the work
   deadline.
4. **Review** — client accepts (`accept_delivery`, escrow releases) or
   disputes with a reason (`open_dispute`) inside the review window.
   Silence past the window auto-releases to the worker.
5. **Respond** — the worker may answer the dispute (`respond_dispute`)
   before adjudication; adjudication unlocks on response or window expiry.
6. **Adjudicate** — anyone calls `adjudicate`. Inside a nondet block, the
   leader renders the deliverable page to text (raw-fetch fallback with tags
   stripped) and an LLM judges it against spec + criteria + dispute +
   response, returning one verdict from the closed set `FULL / PARTIAL /
   FAIL`. Every validator independently re-fetches and re-judges and agrees
   only on the same verdict word (`gl.vm.run_nondet_unsafe`). The sha256 of
   the judged page text is stored as `evidence_hash`. All party/page text is
   fenced in the prompt as untrusted data.
7. **Settle** — payouts are external messages to the parties' wallets.
   `PARTIAL` in round 1 opens a revision window instead of paying out; a
   second `PARTIAL`, or no revision, splits 50/50.

Timeouts (`settle_timeout`, callable by anyone) cover unclaimed tasks,
worker no-show, client silence, and abandoned revisions, so escrow can
never lock forever. There is **no admin, owner, pause, upgrade, or
withdrawal path** — every payout follows the state machine. An append-only
on-chain audit log (`get_log`) records each transition; `get_task` exposes
full task state, verdict, reason, and evidence hash.

## Why this needs an Intelligent Contract

The acceptance criteria are natural language ("the page warns it is not a
service and should not be relied on for testing"), the evidence is a live
web page, and the decision is subjective. A deterministic contract cannot
evaluate any of that; a single off-chain judge would be a trusted party.
Here the fetch + judgment happen inside consensus: validators must
independently reach the same verdict before money moves.

## Run the demo

Requires Node 18+. Studionet only — accounts are throwaway and funded via
Studionet's built-in simulation faucet (`sim_fundAccount`); no real funds.

```bash
npm install
npm run demo
```

The demo deploys a fresh contract and runs three tasks end to end
(~10 minutes; each Studionet transaction takes ~40s to finalize):

- **Task A** — dispute path: create+fund 2 GEN → claim → deliver
  `https://example.com/` → client disputes → worker responds →
  adjudication → settlement.
- **Task B** — accept path: 1 GEN released on client acceptance.
- **Task C** — timeout path: unclaimed task refunds after its claim window.

Studionet is fee-charging, so the script estimates protocol fees
(`estimateTransactionFeesForWrite`) and passes them separately from the
escrow `value`, and verifies `isSuccessful(tx)` after finalization.

## Demo evidence (2026-12-14, Studionet)

Contract `0x9eF1c477e52f59E125a20f658FcA0B836D3eA733`, deploy tx
`0x2d0d99ea14f3e189da176f2e72e23eeb99ce1364d8251b541f2cb489aa1745a7`.
Demo client `0xacf83E29C74147F820C3132e0542B3c34E3a5490`,
worker `0x32E985F241d9041De82b898339bd2551D71234A4`.

| Step | Tx | Result |
| --- | --- | --- |
| A create_task (2 GEN) | `0xf681e37998f7278a3f8ca217d366c7d501119681a6df0bad3c1c7cd741f4f508` | OPEN |
| A claim_task | `0x1ff53e89bcd08f810c5fc33c7eda3610166376c8dbad461693edaf26121402ea` | CLAIMED |
| A submit_delivery | `0x2adeed64652579c60c6597fc5ec3efa58c4632ef1732c27323c91bbbbe726fa0` | DELIVERED |
| A open_dispute | `0x8ec4c24008d885c8167ed2f149e95780786baef0bee56f6ee3b4dc5c261fae94` | DISPUTED |
| A respond_dispute | `0x60ceac381498fa72c184de5c9cc349a8f7c0813acac8531a93d1e3eaf7167f91` | RESPONDED |
| A adjudicate | `0x9f3b497c76fbc6ec1712126312e32a9f22bb8fc854bcaecf5dacbf48a3e628e9` | **FULL → SETTLED, 2 GEN to worker** |
| B create_task (1 GEN) | `0xdcaa921409ec6774399de9be7ae5841b0cca4fea20a563bd67c87912810382f7` | OPEN |
| B claim_task | `0xd3bec1815008f6eec52303b01a8428767413a34d5f51b0d26b8968beaeca6fdb` | CLAIMED |
| B submit_delivery | `0xa7dc499ed99f30567d044e7e5d2ecfc5adffee4756d4e7d69661faf8fadb9764` | DELIVERED |
| B accept_delivery | `0x833b73bb9872d7ad1e2cddfdb0643e07ea767fe97690ce33a8a747cef1a396d0` | SETTLED, 1 GEN to worker |
| C create_task (1 GEN) | `0x7e18459f9b0dfd3eba253ff81f067314ddc7504d12bc563512d3a23728b18bcc` | OPEN |
| C settle_timeout | `0xb1f1218b7e496050b432bc433db09c78feee85f85929725f8f686d37ad466f3d` | REFUNDED, 1 GEN to client |

Adjudication verdict reason: "The deliverable meets all acceptance
criteria, including the required wording and warning across multiple
languages." Evidence hash:
`aa8c4320fabb468930b605f5f365b1beaf2ac42b081eed50083e26d26cb3c159`.
Final balances verified on-chain: worker 4.999… GEN (2 funded + 3 paid −
fees), client 16.999… GEN (20 funded − 4 escrowed + 1 refunded − fees),
contract 0. Full machine-readable record in `demo-result.json`.

Earlier iterations also exercised the other verdicts on Studionet: a
`PARTIAL` verdict opening the revision round, revised delivery, and
settlement (contract `0xD7627Aec82cfEBC77AD950447FBa072dD43e5B1a`,
adjudicate tx `0x9d0cdd9c354595fda23625e41cfd926d29d0e92098d4010481af9a46b4950e1d`),
and a `FAIL` verdict refunding the client
(adjudicate tx `0xf76701585e82ec6669394a044898578494dac2f73c200ac395bad9ab6c8c3cb4`).

## Layout

- `contracts/second_draft.py` — the Intelligent Contract (single file)
- `scripts/demo.mjs` — deploy + full lifecycle demo (genlayer-js)
- `demo-result.json` — recorded addresses, tx hashes, verdicts, audit log

## Security notes

- Closed verdict set; off-list LLM output is rejected by leader and
  validators alike.
- Spec, criteria, summary, dispute, response, and page content are fenced
  as untrusted data in the judge prompt (prompt-injection boundary).
- Input bounds on every text field and window; escrow amount bounds;
  http(s) deliverables only.
- Storage writes and transfers happen only outside the nondet block, after
  consensus.
- Known limits: the judge sees rendered text (first 12k chars), so
  image-only or login-walled deliverables judge poorly; `evidence_hash` is
  the leader's copy of the page text (validators agree on the verdict, not
  the hash); a page that changes between delivery and adjudication is
  judged as fetched at adjudication time.
