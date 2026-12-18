import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import verifications from "./api/verifications";
import "./policies";
import { VerificationProcessor } from "./processors/VerificationProcessor";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: verifications,
  },
  {
    type: Hook.Processor,
    value: VerificationProcessor,
  },
]);
