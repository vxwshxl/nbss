-- Who signs the software-fee invoice, and their signature.
--
-- Was a fixed image and name in fee-workspace.tsx. Now a developer sets it on Console →
-- Software fee (and SecurityERP's platform admin for every agency at once). signature_image
-- is a small PNG as a data URL, resized and trimmed by the server before it is stored, so the
-- printed invoice needs no storage bucket and no second request. Null: the built-in signature
-- (public/img/signature-veeshal-bodosa.png).

alter table software_fee_settings
  add column if not exists signatory_name  text not null default 'Veeshal D. Bodosa',
  add column if not exists signatory_title text not null default 'CTO & Product R&D Lead',
  add column if not exists signature_image text;

alter table software_fee_settings drop constraint if exists software_fee_settings_signature_image_check;
alter table software_fee_settings add constraint software_fee_settings_signature_image_check
  check (signature_image is null or (signature_image ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and length(signature_image) <= 400000));
alter table software_fee_settings drop constraint if exists software_fee_settings_signatory_check;
alter table software_fee_settings add constraint software_fee_settings_signatory_check
  check (length(trim(signatory_name)) between 2 and 80 and length(trim(signatory_title)) between 2 and 80);

update software_fee_settings set signatory_name = 'Veeshal D. Bodosa', signatory_title = 'CTO & Product R&D Lead' where id;

notify pgrst, 'reload schema';
