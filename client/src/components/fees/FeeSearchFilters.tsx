export type FeeSearchFilterValues = {
  pending: boolean;
  minBalance: string;
  noPayment: "" | "this-month" | "last-month" | "both";
  billingMode: "" | "MONTHLY" | "YEARLY";
};

export const emptyFeeSearchFilters: FeeSearchFilterValues = {
  pending: false,
  minBalance: "",
  noPayment: "",
  billingMode: "",
};

export function feeSearchFilterParams({ pending, minBalance, noPayment, billingMode }: FeeSearchFilterValues) {
  const params = new URLSearchParams();
  if (pending) params.set("pending", "1");
  if (minBalance) params.set("minBalance", minBalance);
  if (noPayment) params.set("noPayment", noPayment);
  if (billingMode) params.set("billingMode", billingMode);
  return params;
}

export function FeeSearchFilters({
  value,
  onChange,
}: {
  value: FeeSearchFilterValues;
  onChange: (value: FeeSearchFilterValues) => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm text-slate-700">
        Minimum outstanding (₹)
        <input
          className="mt-1 block w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[44px]"
          inputMode="numeric"
          placeholder="e.g. 5000"
          value={value.minBalance}
          onChange={(event) => {
            const minBalance = event.target.value.replace(/[,₹\s]/g, "");
            if (/^\d{0,15}$/.test(minBalance)) onChange({ ...value, minBalance });
          }}
        />
      </label>
      <label className="text-sm text-slate-700">
        No payment recorded
        <select
          className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[44px]"
          value={value.noPayment}
          onChange={(event) => onChange({
            ...value,
            noPayment: event.target.value as FeeSearchFilterValues["noPayment"],
          })}
        >
          <option value="">Any payment history</option>
          <option value="this-month">This month</option>
          <option value="last-month">Last month</option>
          <option value="both">Neither this month nor last month</option>
        </select>
      </label>
      <label className="text-sm text-slate-700">
        Account type
        <select
          className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[44px]"
          value={value.billingMode}
          onChange={(event) => onChange({
            ...value,
            billingMode: event.target.value as FeeSearchFilterValues["billingMode"],
          })}
        >
          <option value="">All accounts</option>
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
        </select>
      </label>
      <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={value.pending}
          onChange={(event) => onChange({ ...value, pending: event.target.checked })}
        />
        Pending fees only
      </label>
    </div>
  );
}
