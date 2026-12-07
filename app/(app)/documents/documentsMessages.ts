// Exact texts the Documents page shows instead of the list (word for word from the SRS).

// SRS-201.3: shown to a signed-in user who follows zero towns while the Towns I
// follow scope is selected. With All towns (SRS-213.2) the list shows instead.
export const SETUP_MESSAGE = 'Follow at least one town to see documents here.';

// SRS-201.4: the link shown with the setup message. The Towns section is the
// first section of the Preferences page, so the link opens the town selection.
export const SETUP_LINK_TEXT = 'Choose towns to follow';
export const SETUP_LINK_HREF = '/preferences';

// SRS-201.2: shown when the user follows at least one town and the Towns I follow
// scope contains zero documents.
export const EMPTY_LIST_MESSAGE = 'No documents have been retrieved for the towns you follow yet.';

// Shown when the All towns scope (SRS-213.2) contains zero documents. The SRS has
// no text for this case, so it follows the wording of the message above.
export const ALL_TOWNS_EMPTY_MESSAGE = 'No documents have been retrieved for any town yet.';

// SRS-216.3: shown when a submitted title search matches zero documents.
export const NO_RESULTS_MESSAGE = 'No documents match your search.';
