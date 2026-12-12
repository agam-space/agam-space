import { ClientRegistry } from '../registry/client.registry';
import { deriveIndexKey } from './index-key';
import { buildNameHint } from './name-hint';

/**
 * Builds a `nameHint` for a file/folder name using the session CMK. Returns
 * `undefined` on any failure: hints are derived data and must never block or
 * fail the underlying write.
 */
export async function buildNameHintForName(
  name: string | null | undefined
): Promise<string | undefined> {
  if (!name) {
    return undefined;
  }

  try {
    const cmk = await ClientRegistry.getCryptoKeyOperationsService().getCMK();
    if (!cmk) {
      return undefined;
    }

    return await buildNameHint(name, deriveIndexKey(cmk));
  } catch {
    return undefined;
  }
}
