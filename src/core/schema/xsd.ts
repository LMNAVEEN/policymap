import raw from './TrustFrameworkPolicy_0.3.0.0.xsd?raw';

/**
 * Microsoft's B2C policy schema, as published. Its patterns are written the .NET way,
 * `^...$`. XSD patterns always match the whole value and have no anchors, so a standard
 * validator reads `^` and `$` as literal characters and rejects every valid value.
 * Removing them keeps the intended meaning.
 */
export const B2C_SCHEMA = raw.replace(/(<xs:pattern value=")\^([^"]*)\$"/g, '$1$2"');
