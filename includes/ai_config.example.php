<?php
// AI assistant settings. copy this file to includes/ai_config.php and put your key there.
// ai_config.php is in .gitignore so the key never gets committed or pushed.
// with no key the assistant just says it isn't set up; the rest of StudyHub works the same.
//
// works with any OpenAI-style chat API. defaults: NVIDIA's free hosted models (build.nvidia.com)

return [
    'api_key'     => '',                                        // nvapi-...
    'base_url'    => 'https://integrate.api.nvidia.com/v1',
    'model'       => 'nvidia/nemotron-3.5-lightning-30b-a3b',                   // small + fast. list: build.nvidia.com/models
    'max_tokens'  => 4000,                                      // room for the model to think first, then answer
    'timeout'     => 150,                                       // seconds before we give up (thinking can take a minute+)
    'daily_limit' => 40,                                        // questions per user per day
    // thinking on: slower (a few seconds) but it follows the rules, e.g. asks instead of guessing a meeting time
    'request_extra' => ['chat_template_kwargs' => ['enable_thinking' => true]],
];
