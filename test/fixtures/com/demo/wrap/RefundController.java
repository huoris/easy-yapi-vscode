package com.demo.wrap;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 用户退款
 */
@RestController
public class RefundController {

    /** 退款列表 */
    @PostMapping("/wrap/refund/list")
    public ApiResult<Page<RefundVo>> list() {
        return null;
    }
}
