<?php
// tiny .zip writer that streams straight to the browser.
// the zip extension isn't enabled in XAMPP here, so this writes the format by hand
// (deflate via zlib, which is enabled). fine for backups: every entry is read into memory
// once, and uploads are capped at 10 MB each. no ZIP64, so the archive must stay under 4 GB.

final class ZipWriter
{
    private int $offset = 0;
    private string $central = '';
    private int $count = 0;

    public function addFile(string $name, string $data, ?int $mtime = null): void
    {
        if ($this->count >= 0xFFFF) {
            throw new RuntimeException('Too many files for one backup.');
        }
        $name = str_replace('\\', '/', $name);
        $crc = crc32($data);
        $size = strlen($data);
        $packed = function_exists('gzdeflate') ? gzdeflate($data, 6) : false;
        // keep it stored when deflate doesn't help (images, pdfs, zips are already compressed)
        if ($packed === false || strlen($packed) >= $size) {
            $method = 0;
            $packed = $data;
        } else {
            $method = 8;
        }
        if ($this->offset + strlen($packed) > 0xFFFFFFFF) {
            throw new RuntimeException('Backup is over 4 GB.');
        }
        [$time, $date] = self::dosTime($mtime ?? time());
        $flags = 0x0800; // names are UTF-8

        $local = pack('VvvvvvVVVvv', 0x04034b50, 20, $flags, $method, $time, $date,
            $crc, strlen($packed), $size, strlen($name), 0);
        $this->central .= pack('VvvvvvvVVVvvvvvVV', 0x02014b50, 20, 20, $flags, $method, $time, $date,
            $crc, strlen($packed), $size, strlen($name), 0, 0, 0, 0, 0, $this->offset) . $name;
        $this->count++;

        $this->out($local . $name);
        $this->out($packed);
    }

    public function finish(): void
    {
        $start = $this->offset;
        $this->out($this->central);
        $this->out(pack('VvvvvVVv', 0x06054b50, 0, 0, $this->count, $this->count,
            strlen($this->central), $start, 0));
        flush();
    }

    private function out(string $bytes): void
    {
        echo $bytes;
        $this->offset += strlen($bytes);
    }

    private static function dosTime(int $ts): array
    {
        $d = getdate(max($ts, 315532800)); // zip dates start in 1980
        return [
            ($d['hours'] << 11) | ($d['minutes'] << 5) | intdiv($d['seconds'], 2),
            (($d['year'] - 1980) << 9) | ($d['mon'] << 5) | $d['mday'],
        ];
    }
}
