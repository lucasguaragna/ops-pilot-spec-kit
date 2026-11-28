import { runPendingActionStoreContract } from "../store/pending-action-store-contract.ts";
import { FakePendingActionStore } from "./fake-pending-action-store.ts";

runPendingActionStoreContract("fake", () => new FakePendingActionStore());
