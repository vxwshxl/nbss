// Framer Motion's animation engine, loaded after the page is interactive (see LazyMotion in
// the site header and the WhatsApp button). Imported only dynamically, so it stays out of
// the first-load bundle.
export { domAnimation as default } from "framer-motion";
