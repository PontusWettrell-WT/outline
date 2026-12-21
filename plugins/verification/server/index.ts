import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import changeRequests from "./api/changeRequests";
import verifications from "./api/verifications";
import "./policies";
import { ChangeRequestProcessor } from "./processors/ChangeRequestProcessor";
import { VerificationProcessor } from "./processors/VerificationProcessor";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: verifications,
  },
  {
    ...config,
    type: Hook.API,
    value: changeRequests,
  },
  {
    type: Hook.Processor,
    value: VerificationProcessor,
  },
  {
    type: Hook.Processor,
    value: ChangeRequestProcessor,
  },
]);
