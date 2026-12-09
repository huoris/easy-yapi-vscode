package com.demo.common;

import java.util.List;

public class Page<T> {
    /** 总数 */
    private long total;
    /** 当前页 */
    private int page;
    /** 记录 */
    private List<T> records;
}
