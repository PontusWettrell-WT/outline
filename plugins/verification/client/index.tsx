import { createLazyComponent } from "~/components/LazyLoad";
import { Hook, PluginManager } from "~/utils/PluginManager";
import config from "../plugin.json";
import Icon from "./Icon";

PluginManager.add([
  {
    ...config,
    type: Hook.Settings,
    value: {
      group: "Workspace",
      icon: Icon,
      description:
        "Set how long a verification stays valid before a document becomes outdated.",
      component: createLazyComponent(() => import("./Settings")),
      enabled: (_team, user) => user.isAdmin,
    },
  },
]);
