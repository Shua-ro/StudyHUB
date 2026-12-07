<?php
// AI assistant settings. copy this file to includes/ai_config.php and put your key there.
// ai_config.php is in .gitignore so the key never gets committed or pushed.
// with no key the assistant just says it isn't set up; the rest of StudyHub works the same.
//
// works with any OpenAI-style chat API. defaults: NVIDIA's free hosted models (build.nvidia.com)

return [
    'api_key'     => '',                                        // nvapi-...
    'base_url'    => 'https://integrate.api.nvidia.com/v1',
    'model'       => 'google/gemma-3-12b-it',                   // small + fast. list: build.nvidia.com/models
    'max_tokens'  => 400,                                       // keeps answers short (and token use low)
    'timeout'     => 20,                                        // seconds before we give up
    'daily_limit' => 40,                                        // questions per user per day
];
