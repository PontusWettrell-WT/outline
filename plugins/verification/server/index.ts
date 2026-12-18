import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import verifications from "./api/verifications";
import "./policies";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: verifications,
  },
]);
