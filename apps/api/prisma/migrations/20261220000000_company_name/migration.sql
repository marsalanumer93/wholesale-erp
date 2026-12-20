-- Rename the company from the demo name to DAA Wholesale (only if still the demo name).
UPDATE "company_settings"
SET "companyName" = 'DAA Wholesale', "legalName" = 'DAA Wholesale'
WHERE "companyName" = 'Acme Wholesale Supply';
