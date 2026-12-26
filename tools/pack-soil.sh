#!/bin/bash
# Packs surface scans into public/soil.webp: from the top, a row for each layer with its slope along
# x, its slope along y, its height and its brightness, as grey squares. Needs curl, unzip
# and ImageMagick 7. All scans are CC0 1.0 from https://ambientcg.com/a/<name>.
set -eu
size=512
layers="Grass004 Ground067 Gravel022 Rock026 Ground080 Ground055S Ground083 Ground031 Rocks008 Ground077"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
rows=()
for name in $layers
do
    curl -fsSL "https://ambientcg.com/get?file=${name}_1K-PNG.zip" -o "$scratch/$name.zip"
    unzip -q "$scratch/$name.zip" '*_*.png' -d "$scratch"
    map="$scratch/${name}_1K-PNG"
    magick "${map}_NormalGL.png" -set colorspace RGB -filter Box -resize "${size}x${size}!" -set colorspace sRGB -channel R -separate -depth 8 "$scratch/$name-0.png"
    magick "${map}_NormalGL.png" -set colorspace RGB -filter Box -resize "${size}x${size}!" -set colorspace sRGB -channel G -separate -depth 8 "$scratch/$name-1.png"
    magick "${map}_Displacement.png" -set colorspace RGB -channel R -separate -filter Box -resize "${size}x${size}!" -normalize -set colorspace sRGB -depth 8 "$scratch/$name-2.png"
    # Linear brightness over its mean, less what is broader than an eighth of the scan, which would show as repeats; stored as the root of a quarter of it.
    magick "${map}_Color.png" -colorspace RGB -filter Box -resize "${size}x${size}!" -grayscale Rec709Luminance -set colorspace sRGB -virtual-pixel tile "$scratch/light.miff"
    magick "$scratch/light.miff" -virtual-pixel tile -blur 0x64 "$scratch/broad.miff"
    magick "$scratch/light.miff" "$scratch/broad.miff" -fx 'sqrt(min(1,u/(4*max(v,0.001))))' -depth 8 "$scratch/$name-3.png"
    magick "$scratch/$name-0.png" "$scratch/$name-1.png" "$scratch/$name-2.png" "$scratch/$name-3.png" +append "$scratch/$name-row.png"
    rows+=("$scratch/$name-row.png")
done
magick "${rows[@]}" -append -colorspace Gray -quality "${1:-76}" public/soil.webp
