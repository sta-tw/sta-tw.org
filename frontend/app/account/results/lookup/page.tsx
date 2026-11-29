import { redirect } from "next/navigation";

/** The lookup page was folded into the 志願序 list; keep old links working. */
export default function Page() {
    redirect("/account/results/");
}
