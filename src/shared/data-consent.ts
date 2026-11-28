// Firefox data-collection consent for the Focus mode purchase check. The Firefox manifest
// declares data_collection_permissions.optional: ["financialAndPaymentInfo"], so on Firefox
// no purchase code may leave the device until the user grants that permission. Chrome has
// no such permission: there the check is always allowed.

export const PURCHASE_DATA_COLLECTION = ["financialAndPaymentInfo"] as const;

type Permissions = Partial<Pick<typeof chrome.permissions, "contains" | "request">> | undefined;

const query = () => ({ data_collection: [...PURCHASE_DATA_COLLECTION] });

/** Whether the purchase check may send the purchase code now. Never prompts. */
export async function hasPurchaseConsent(permissions: Permissions, firefox: boolean): Promise<boolean> {
  if (!firefox) return true;
  if (typeof permissions?.contains !== "function") return false;
  try {
    return (await permissions.contains(query())) === true;
  } catch {
    return false;
  }
}

/**
 * Asks for the permission. Call it straight from a click in an extension page (no await
 * before it): Firefox shows the prompt only while it handles that user input.
 */
export function requestPurchaseConsent(permissions: Permissions, firefox: boolean): Promise<boolean> {
  if (!firefox) return Promise.resolve(true);
  if (typeof permissions?.request !== "function") return Promise.resolve(false);
  try {
    return Promise.resolve(permissions.request(query())).then(
      (granted) => granted === true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}
