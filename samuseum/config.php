<?php
/* Everything you need to change is in this file. Upload it once; later updates must not overwrite it. */
return [
    'site_name' => 'SA Museum',
    'site_url'  => 'https://samuseum.co.za',   // no slash at the end
    'email'     => '',                          // public contact address for corrections; hidden while empty

    // The main editor. Sign in at /studio with this email and password (10+ characters).
    // Volunteer applications open once both are filled in.
    'editor_name'     => 'The editor',
    'editor_email'    => '',
    'studio_password' => '',

    // Automatic Copilot safety check, through Azure OpenAI, the Microsoft service for running these models on a website.
    // Optional. While empty, editors copy the check into Copilot and paste its answer back.
    'copilot' => [
        'endpoint'   => '',        // such as https://your-name.openai.azure.com
        'key'        => '',
        'deployment' => '',        // the name you gave the model in Azure
    ],

    // Payfast (payfast.io > Settings > Integration). Card and EFT donations switch on when the ID and key are filled in.
    'payfast' => [
        'merchant_id'  => '',
        'merchant_key' => '',
        'passphrase'   => '',      // must match the passphrase in your Payfast account. Monthly giving needs one.
        'sandbox'      => false,   // true = test payments with your Payfast sandbox details
    ],

    // Direct bank transfer details, shown on the Donate page when filled in.
    'bank' => ['holder' => '', 'bank' => '', 'account' => '', 'branch' => '', 'type' => ''],

    // Only fill in if SARS has approved you to issue Section 18A tax certificates.
    'pbo_number' => '',
];
