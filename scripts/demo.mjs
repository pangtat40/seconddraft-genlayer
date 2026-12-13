// SecondDraft end-to-end demo on GenLayer Studionet (chain 61999).
// Throwaway in-memory accounts, funded only via Studionet's built-in
// simulation faucet (sim_fundAccount). No real funds anywhere.
//
// Flow:
//   Task A: create+fund -> claim -> deliver -> dispute -> respond ->
//           adjudicate (validators fetch the page, LLM judges) -> settle
//   Task B: create+fund -> claim -> deliver -> client accepts -> settle
//   Task C: create+fund -> nobody claims -> timeout refund
import { readFileSync, writeFileSync } from "node:fs";
import { createAccount, createClient, isSuccessful } from "genlayer-js";
import { studionet } from "genlayer-js/chains";

const RPC = "https://studio.genlayer.com/api";
const GEN = 10n ** 18n;
const result = { network: "studionet", chainId: 61999, steps: [] };

const clientAccount = createAccount();
const workerAccount = createAccount();
const client = createClient({ chain: studionet, account: clientAccount });
const worker = createClient({ chain: studionet, account: workerAccount });
result.client = clientAccount.address;
result.worker = workerAccount.address;
console.log("client:", result.client);
console.log("worker:", result.worker);

async function fund(address, gen) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "sim_fundAccount",
      params: [address, Number(gen * GEN)],
    }),
  });
  const body = await res.json();
  if (body.error) throw new Error("fund failed: " + JSON.stringify(body.error));
}

async function send(who, label, call) {
  // Studionet is fee-charging: estimate the protocol fee, keep the
  // escrow `value` separate from the fee deposit.
  const estimate = await who.estimateTransactionFeesForWrite(call);
  const hash = await who.writeContract({
    ...call,
    fees: { distribution: estimate.distribution, feeValue: estimate.feeValue },
  });
  const tx = await who.waitForFinalization({ hash, interval: 3000, retries: 100 });
  const ok = isSuccessful(tx);
  console.log(label, hash, ok ? "OK" : "FAILED " + tx.statusName + "/" + tx.txExecutionResultName);
  result.steps.push({ label, hash, success: ok });
  if (!ok) throw new Error(label + " failed");
  return hash;
}

async function read(functionName, args = []) {
  return client.readContract({ address: result.contract, functionName, args });
}

await fund(result.client, 20n);
await fund(result.worker, 2n);

// --- deploy ---------------------------------------------------------------
const code = readFileSync(new URL("../contracts/second_draft.py", import.meta.url));
const deployEstimate = await client.estimateTransactionFees();
const deployHash = await client.deployContract({
  code, args: [],
  fees: { distribution: deployEstimate.distribution, feeValue: deployEstimate.feeValue },
});
const deployTx = await client.waitForFinalization({ hash: deployHash, interval: 3000, retries: 100 });
if (!isSuccessful(deployTx)) throw new Error("deploy failed: " + deployTx.statusName);
result.contract = deployTx.data?.contract_address ?? deployTx.to_address;
result.deployTx = deployHash;
console.log("contract:", result.contract, "deploy tx:", deployHash);

const windows = [3600, 3600, 3600, 3600, 3600]; // claim/work/review/response/revision

// --- Task A: dispute -> adjudication --------------------------------------
await send(client, "A create_task", {
  address: result.contract, functionName: "create_task",
  args: [
    "Example domain landing page",
    "Publish a simple landing page explaining that the domain is for use " +
      "in documentation examples.",
    "1) The page identifies itself as the Example Domain. 2) Body text " +
      "says the domain is for use in documentation examples without " +
      "needing permission. 3) The page warns it is not a service and " +
      "should not be relied on for testing and monitoring.",
    result.worker, ...windows,
  ],
  value: 2n * GEN,
});
await send(worker, "A claim_task", {
  address: result.contract, functionName: "claim_task", args: [0],
});
await send(worker, "A submit_delivery", {
  address: result.contract, functionName: "submit_delivery",
  args: [0, "https://example.com/", "Landing page is live at the URL."],
});
await send(client, "A open_dispute", {
  address: result.contract, functionName: "open_dispute",
  args: [0, "I do not see the required permission wording or the warning."],
});
await send(worker, "A respond_dispute", {
  address: result.contract, functionName: "respond_dispute",
  args: [0, "The paragraph says the domain is for use in documentation " +
            "examples without needing permission, and warns it is not a " +
            "service and should not be relied on for testing."],
});
const workerBefore = await client.getBalance({ address: result.worker });
await send(client, "A adjudicate", {
  address: result.contract, functionName: "adjudicate", args: [0],
});
result.taskA = await read("get_task", [0]);
console.log("A verdict:", result.taskA.verdict, "|", result.taskA.verdict_reason);
console.log("A status:", result.taskA.status, "paid_worker:", result.taskA.paid_worker);
const workerAfter = await client.getBalance({ address: result.worker });
result.workerBalanceDeltaA = (workerAfter - workerBefore).toString();
console.log("worker balance delta (wei):", result.workerBalanceDeltaA);

// If PARTIAL, exercise the revision round with the same deliverable.
if (result.taskA.status === "REVISION") {
  await send(worker, "A submit_revision", {
    address: result.contract, functionName: "submit_delivery",
    args: [0, "https://example.com/", "Revised: heading and link verified."],
  });
  await send(client, "A accept_revision", {
    address: result.contract, functionName: "accept_delivery", args: [0],
  });
  result.taskA = await read("get_task", [0]);
  console.log("A after revision:", result.taskA.status, result.taskA.paid_worker);
}

// --- Task B: accept path ----------------------------------------------------
await send(client, "B create_task", {
  address: result.contract, functionName: "create_task",
  args: [
    "One-paragraph explainer",
    "Publish a page explaining what the Example Domain is for.",
    "The page states the domain is for use in documentation examples " +
      "without needing permission.",
    "", ...windows,
  ],
  value: 1n * GEN,
});
await send(worker, "B claim_task", {
  address: result.contract, functionName: "claim_task", args: [1],
});
await send(worker, "B submit_delivery", {
  address: result.contract, functionName: "submit_delivery",
  args: [1, "https://example.com/", "Explainer page delivered."],
});
await send(client, "B accept_delivery", {
  address: result.contract, functionName: "accept_delivery", args: [1],
});
result.taskB = await read("get_task", [1]);
console.log("B status:", result.taskB.status, "paid_worker:", result.taskB.paid_worker);

// --- Task C: unclaimed timeout refund ---------------------------------------
await send(client, "C create_task", {
  address: result.contract, functionName: "create_task",
  args: [
    "Nobody will claim this",
    "A task used to prove the unclaimed-timeout refund path.",
    "Any deliverable at all.",
    "", 60, 3600, 3600, 3600, 3600,
  ],
  value: 1n * GEN,
});
console.log("waiting 70s for claim window to expire...");
await new Promise((r) => setTimeout(r, 70000));
await send(worker, "C settle_timeout", {
  address: result.contract, functionName: "settle_timeout", args: [2],
});
result.taskC = await read("get_task", [2]);
console.log("C status:", result.taskC.status, "paid_client:", result.taskC.paid_client);

result.log = await read("get_log", [0, 100]);
result.escrowBalance = await read("escrow_balance");
console.log("audit log:", result.log);
console.log("contract escrow balance (wei):", result.escrowBalance);

writeFileSync(new URL("../demo-result.json", import.meta.url),
  JSON.stringify(result, null, 2, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
console.log("wrote demo-result.json");
