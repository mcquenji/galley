import { useQuery } from "@tanstack/react-query";
import { MenuSection } from "react-aria-components";
import type { Settings } from "../../shared/protocol";
import { api, messageOf, queryClient, settingsQuery } from "../lib/api";
import { Item, toast } from "./controls";

function setFormatOnSave(formatOnSave: boolean) {
  const { queryKey } = settingsQuery;
  const before = queryClient.getQueryData(queryKey);
  queryClient.setQueryData<Settings>(queryKey, { formatOnSave });
  api.patch("/settings", { formatOnSave }).then(
    () =>
      formatOnSave &&
      toast("Your source is now tidied up when you press Ctrl+S and when you leave a file."),
    (e) => {
      queryClient.setQueryData(queryKey, before);
      toast(messageOf(e), "error");
    },
  );
}

/** The part of a menu that switches the user's own settings. */
export function SettingsSection() {
  const { data } = useQuery(settingsQuery);
  return (
    <MenuSection
      aria-label="Editing"
      selectionMode="multiple"
      selectedKeys={data?.formatOnSave ? ["tidy"] : []}
      onSelectionChange={(k) => setFormatOnSave(k === "all" || k.has("tidy"))}
    >
      <Item id="tidy" isDisabled={!data}>
        Tidy up on save
      </Item>
    </MenuSection>
  );
}
